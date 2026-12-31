import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SpawnOptions, SpawnResult, defaultSpawn } from '../src/deps';
import { scaffoldSiteTheme } from '../src/scaffold/site-theme';
import { parseEngineOutput } from '../src/site-theme/engine';
import { checkThemeFiles } from '../src/site-theme/files';
import { engineForTests } from './helpers/site-engine';
import { oneJson, withStore } from './helpers/with-store';

const engine = engineForTests();
const needEngine = { skip: engine ? false : 'the built site engine is not available (set QD_SITE_ENGINE)' };

interface Call {
    command: string;
    args: string[];
    options?: SpawnOptions;
}

/**
 * A spawn for the tests. `node` (the engine) runs for real when `real` is set, else answers `engineOutput` (stdout/stderr/code
 * of a fake engine); everything else is npm: `pack` lists nothing, `publish` succeeds.
 */
function spawner(opts: { real?: boolean; engine?: Partial<SpawnResult>; engines?: Array<Partial<SpawnResult>>; prepack?: (packageDir: string) => void } = {}) {
    const calls: Call[] = [];
    let engineRun = 0;
    const spawn = async (command: string, args: string[], options?: SpawnOptions): Promise<SpawnResult> => {
        calls.push({ command, args, options });
        if (command === 'node') return opts.real ? defaultSpawn(command, args, options) : { code: 0, stdout: '', stderr: '', ...(opts.engines ? opts.engines[Math.min(engineRun++, opts.engines.length - 1)] : opts.engine) };
        if (command === 'tar') return defaultSpawn(command, args, options);
        if (args[0] === 'pack' && args.includes('--pack-destination')) {
            // npm pack: a real tarball of the folder (what `files` lists is not applied here); prepack may change the files first
            const dest = args[args.indexOf('--pack-destination') + 1];
            const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-test-pack-'));
            try {
                fs.cpSync(options?.cwd as string, path.join(stage, 'package'), { recursive: true, filter: (f) => !/node_modules/.test(f) });
                opts.prepack?.(path.join(stage, 'package'));
                const manifest = JSON.parse(fs.readFileSync(path.join(stage, 'package', 'package.json'), 'utf-8'));
                const filename = `${String(manifest.name).replace(/^@/, '').replace('/', '-')}-${manifest.version}.tgz`;
                const made = await defaultSpawn('tar', ['-czf', path.join(dest, filename), '-C', stage, 'package']);
                return { code: made.code, stdout: JSON.stringify([{ name: manifest.name, version: manifest.version, filename, files: [] }]), stderr: made.stderr };
            } finally {
                fs.rmSync(stage, { recursive: true, force: true });
            }
        }
        if (args[0] === 'pack') return { code: 0, stdout: '[]', stderr: '' };
        return { code: 0, stdout: '', stderr: '' };
    };
    return { calls, spawn, publishes: () => calls.filter((c) => c.args[0] === 'publish'), engineRuns: () => calls.filter((c) => c.command === 'node') };
}

/** A folder that looks like a built engine, for the tests that answer for it. */
function fakeEngine(root: string): string {
    const dir = path.join(root, 'fake-engine');
    fs.mkdirSync(path.join(dir, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'dist', 'bin.js'), '// not run: the test spawn answers');
    return dir;
}

function theme(cwd: string, name = 'harbor', over: Record<string, unknown> = {}): string {
    const made = scaffoldSiteTheme({ name, title: 'Harbor', description: 'A calm theme', author: 'ada', packageName: `@ada/site-theme-${name}`, withScript: false }, cwd);
    const file = path.join(made.dir, 'package.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf-8')), ...over }, null, 2));
    return made.dir;
}

const claim = (ownerKey: string) => ({ ownerKey, package: `${ownerKey}/site-theme-harbor`, version: '0.9.0', claimedAt: '2026-12-01T00:00:00Z' });
const OK_LINE = 'harbor 1.0.0: 11 files, 0 warnings, no errors';

test('the engine output is read: file, line, field, code, message and the summary', () => {
    const text = [
        'error blocks/note.html:2 forbidden_element: The element <script> is not allowed in a template.',
        'warning theme.json [tokens.colors.muted] low_contrast: muted on background has a contrast of 3.10:1',
        'error screenshots/cover.png missing_cover: A theme needs a cover.',
        '2 errors, 1 warning',
    ].join('\n');
    const { issues, summary } = parseEngineOutput(text);
    assert.equal(summary, '2 errors, 1 warning');
    assert.deepEqual(issues[0], { level: 'error', file: 'blocks/note.html', line: 2, code: 'forbidden_element', message: 'The element <script> is not allowed in a template.' });
    assert.deepEqual([issues[1].level, issues[1].file, issues[1].field, issues[1].code], ['warning', 'theme.json', 'tokens.colors.muted', 'low_contrast']);
    assert.equal(issues[2].line, undefined);
    // a field with brackets of its own
    const nested = parseEngineOutput('error parts/footer.json [document.blocks[0].children[1].settings.align] invalid_option: Alignment is not one of the options.\n1 error, 0 warnings').issues[0];
    assert.deepEqual([nested.file, nested.field, nested.code], ['parts/footer.json', 'document.blocks[0].children[1].settings.align', 'invalid_option']);
    assert.equal(parseEngineOutput(OK_LINE).summary, OK_LINE);
});

// ------------------------------------------------------------------ doctor

test('doctor in a theme folder: the engine errors are listed with file and line and the exit code is 1', async () => {
    await withStore({}, async (env) => {
        const dir = theme(env.h.cwd);
        const sp = spawner({ engine: { code: 1, stderr: 'error blocks/note.html:2 forbidden_element: The element <script> is not allowed in a template.\nerror screenshots/cover.png missing_cover: A theme needs a cover.\n2 errors, 0 warnings\n' } });
        const run = (args: string[]) => env.run(args, { spawn: sp.spawn, cwd: dir, env: { QODALIS_REGISTRY: env.store.url, QD_SITE_ENGINE: fakeEngine(env.h.root) } });
        const r = await run(['doctor']);
        assert.equal(r.code, 1);
        assert.match(r.out, /fail +Theme +2 errors, 0 warnings \(site engine: QD_SITE_ENGINE/);
        assert.match(r.out, /error +blocks\/note\.html:2 forbidden_element: The element <script> is not allowed in a template\./);
        assert.match(r.out, /error +screenshots\/cover\.png missing_cover/);
        assert.deepEqual(sp.engineRuns()[0].args.slice(1), ['theme', 'check', dir]);
        const json = oneJson((await run(['doctor', '--json'])).out) as { ok: boolean; theme: { errors: number; issues: { file: string; line?: number }[] } };
        assert.equal(json.ok, false);
        assert.equal(json.theme.errors, 2);
        assert.deepEqual([json.theme.issues[0].file, json.theme.issues[0].line], ['blocks/note.html', 2]);
    });
});

test('doctor in a theme folder: warnings do not fail; a clean theme is ok', async () => {
    await withStore({}, async (env) => {
        const dir = theme(env.h.cwd);
        const e = { QODALIS_REGISTRY: env.store.url, QD_SITE_ENGINE: fakeEngine(env.h.root) };
        const warn = spawner({ engine: { code: 0, stderr: 'warning theme.json [tokens.colors.muted] low_contrast: muted on background has a contrast of 3.10:1\n', stdout: 'harbor 1.0.0: 11 files, 1 warning, no errors\n' } });
        const w = await env.run(['doctor'], { spawn: warn.spawn, cwd: dir, env: e });
        assert.equal(w.code, 0);
        assert.match(w.out, /warn {2}Theme /);
        assert.match(w.out, /warning theme\.json \[tokens\.colors\.muted\] low_contrast/);
        const clean = spawner({ engine: { stdout: `${OK_LINE}\n` } });
        const c = await env.run(['doctor'], { spawn: clean.spawn, cwd: dir, env: e });
        assert.equal(c.code, 0);
        assert.match(c.out, /ok +Theme +harbor 1\.0\.0: 11 files, 0 warnings, no errors/);
        assert.match(c.out, /ok +Package .*\(site-theme\)/);
    });
});

test('doctor: an engine that cannot run is a failed Theme check that says how to install it', async () => {
    await withStore({}, async (env) => {
        const dir = theme(env.h.cwd);
        const sp = spawner({ engine: { code: 1, stderr: 'npm error 404 Not Found - @qodalis/site-engine\n' } });
        const r = await env.run(['doctor'], { spawn: sp.spawn, cwd: dir, env: { QODALIS_REGISTRY: env.store.url, QD_SITE_ENGINE: fakeEngine(env.h.root) } });
        assert.equal(r.code, 1);
        assert.match(r.out, /fail {2}Theme .*the site engine could not check the theme/);
    });
});

test('the engine is found in the folder\'s node_modules, else npx is used', async () => {
    await withStore({}, async (env) => {
        const dir = theme(env.h.cwd);
        const sp = spawner({ engine: { stdout: `${OK_LINE}\n` } });
        const e = { QODALIS_REGISTRY: env.store.url };
        // not installed: npx
        const npxCalls: Call[] = [];
        const viaNpx = async (command: string, args: string[], options?: SpawnOptions): Promise<SpawnResult> => {
            npxCalls.push({ command, args, options });
            return command === 'npx' ? { code: 0, stdout: `${OK_LINE}\n`, stderr: '' } : { code: 0, stdout: '', stderr: '' };
        };
        assert.equal((await env.run(['doctor'], { spawn: viaNpx, cwd: dir, env: e })).code, 0);
        assert.deepEqual(npxCalls.find((c) => c.command === 'npx')?.args, ['--yes', '@qodalis/site-engine@^3.1.0', 'theme', 'check', dir]);
        // installed in the folder
        const bin = path.join(dir, 'node_modules', '@qodalis', 'site-engine', 'dist', 'bin.js');
        fs.mkdirSync(path.dirname(bin), { recursive: true });
        fs.writeFileSync(bin, '//');
        assert.equal((await env.run(['doctor'], { spawn: sp.spawn, cwd: dir, env: e })).code, 0);
        assert.equal(sp.engineRuns()[0].args[0], bin);
    });
});

test('doctor with the real engine: the scaffold is clean, a broken template is reported at its line', needEngine, async () => {
    await withStore({}, async (env) => {
        const dir = theme(env.h.cwd);
        const e = { QODALIS_REGISTRY: env.store.url, QD_SITE_ENGINE: engine };
        const sp = spawner({ real: true });
        const good = await env.run(['doctor'], { spawn: sp.spawn, cwd: dir, env: e });
        assert.equal(good.code, 0, good.out);
        assert.match(good.out, /ok +Theme .*0 warnings, no errors/);
        const note = path.join(dir, 'blocks', 'note.html');
        fs.writeFileSync(note, fs.readFileSync(note, 'utf-8').replace('<h3>', '<script>x</script><h3>'));
        const bad = await env.run(['doctor'], { spawn: sp.spawn, cwd: dir, env: e });
        assert.equal(bad.code, 1);
        assert.match(bad.out, /error +blocks\/note\.html:2 forbidden_element/);
    });
});

// ------------------------------------------------------------------ publish

test('publish refuses a theme with an error: nothing is published, claimed or submitted; the list has file and line', async () => {
    await withStore({}, async (env) => {
        env.signIn({ claims: [claim('@ada')] });
        const dir = theme(env.h.cwd);
        const sp = spawner({ engine: { code: 1, stderr: 'error blocks/note.html:2 forbidden_element: The element <script> is not allowed in a template.\n1 error, 0 warnings\n' } });
        const r = await env.run(['publish'], { spawn: sp.spawn, cwd: dir, env: { QODALIS_REGISTRY: env.store.url, QD_SITE_ENGINE: fakeEngine(env.h.root) } });
        assert.equal(r.code, 1);
        assert.match(r.err, /error ETHEME: the theme has 1 error, nothing was published:\n {2}- blocks\/note\.html:2: forbidden_element: The element <script> is not allowed/);
        assert.equal(sp.publishes().length, 0);
        assert.equal(env.store.requestsTo('POST', '/submissions').length, 0);
    });
});

test('publish --dry-run lists the theme errors too (and --json keeps them in the document)', async () => {
    await withStore({}, async (env) => {
        const dir = theme(env.h.cwd);
        const sp = spawner({ engine: { code: 1, stderr: 'error css/theme.css:3 css_import: @import is not allowed.\n1 error, 0 warnings\n' } });
        const e = { QODALIS_REGISTRY: env.store.url, QD_SITE_ENGINE: fakeEngine(env.h.root) };
        const r = await env.run(['publish', '--dry-run'], { spawn: sp.spawn, cwd: dir, env: e });
        assert.equal(r.code, 1);
        assert.match(r.out, /Checking @ada\/site-theme-harbor@1\.0\.0 \(site theme\)/);
        assert.match(r.out, /error css\/theme\.css:3: css_import: @import is not allowed\./);
        assert.match(r.out, /1 error: nothing would be published/);
        const j = oneJson((await env.run(['publish', '--dry-run', '--json'], { spawn: sp.spawn, cwd: dir, env: e })).out) as { ok: boolean; kind: string; problems: { level: string; field: string }[] };
        assert.deepEqual([j.ok, j.kind, j.problems[0].level, j.problems[0].field], [false, 'site-theme', 'error', 'css/theme.css:3']);
    });
});

test('publish: warnings are shown and allowed; the theme is published and submitted like another plugin', async () => {
    await withStore({}, async (env) => {
        env.signIn({ claims: [claim('@ada')] });
        const dir = theme(env.h.cwd);
        const sp = spawner({ engine: { code: 0, stdout: 'harbor 1.0.0: 11 files, 1 warning, no errors\n', stderr: 'warning theme.json [tokens.colors.muted] low_contrast: muted on background has a contrast of 3.10:1\n' } });
        const r = await env.run(['publish'], { spawn: sp.spawn, cwd: dir, env: { QODALIS_REGISTRY: env.store.url, QD_SITE_ENGINE: fakeEngine(env.h.root) } });
        assert.equal(r.code, 0, r.err);
        assert.match(r.err, /warn theme\.json \[tokens\.colors\.muted\]: low_contrast/);
        assert.equal(sp.publishes().length, 1);
        assert.match(sp.publishes()[0].args[1], /ada-site-theme-harbor-1\.0\.0\.tgz$/, 'the packed tarball is published, not the folder');
        assert.deepEqual([sp.publishes()[0].args[0], ...sp.publishes()[0].args.slice(2)], ['publish', '--access', 'public']);
        assert.equal((r.err.match(/low_contrast/g) ?? []).length, 1, 'a warning is printed once');
        assert.equal(sp.publishes()[0].options?.cwd, dir);
        assert.deepEqual(env.store.requestsTo('POST', '/submissions')[0].body, { name: '@ada/site-theme-harbor' });
        assert.ok(sp.calls.findIndex((c) => c.command === 'node') < sp.calls.findIndex((c) => c.args[0] === 'publish'), 'the check runs before npm publish');
    });
});

test('publish verifies qodalis.kind and the keyword before the engine runs', async () => {
    await withStore({}, async (env) => {
        env.signIn({ claims: [claim('@ada')] });
        const e = { QODALIS_REGISTRY: env.store.url, QD_SITE_ENGINE: fakeEngine(env.h.root) };
        const noKind = theme(env.h.cwd, 'nokind', { qodalis: {} });
        let sp = spawner();
        let r = await env.run(['publish'], { spawn: sp.spawn, cwd: noKind, env: e });
        assert.equal(r.code, 1);
        assert.match(r.err, /EMANIFEST.*\n {2}- qodalis\.kind: a site theme needs "qodalis": \{ "kind": "site-theme" \}/);
        const noKeyword = theme(env.h.cwd, 'nokeyword', { keywords: ['x'] });
        sp = spawner();
        r = await env.run(['publish'], { spawn: sp.spawn, cwd: noKeyword, env: e });
        assert.equal(r.code, 1);
        assert.match(r.err, /- keywords: keywords must include "qodalis-site-theme"/);
        assert.equal(sp.engineRuns().length + sp.publishes().length, 0);
    });
});

test('publish: "files" must carry the whole theme and nothing outside the package rules', async () => {
    await withStore({}, async (env) => {
        env.signIn({ claims: [claim('@ada')] });
        const e = { QODALIS_REGISTRY: env.store.url, QD_SITE_ENGINE: fakeEngine(env.h.root) };
        const engineOk = { engine: { stdout: `${OK_LINE}\n` } };
        const cases: [string, Record<string, unknown>, RegExp][] = [
            ['leftout', { files: ['theme.json', 'screenshots', 'assets', 'blocks', 'parts', 'pages'] }, /files: this file is not covered by "files".*css\/theme\.css/],
            ['nofiles', { files: undefined }, /files: a theme needs "files"/],
            ['everything', { files: ['.'] }, /files: "\." is not part of a theme package/],
            ['src', { files: ['theme.json', 'screenshots', 'assets', 'css', 'blocks', 'parts', 'pages', 'src'] }, /files: "src" is not part of a theme package/],
            ['escape', { files: ['../x'] }, /"\.\.\/x" is not a path inside the package/],
        ];
        for (const [name, over, message] of cases) {
            const dir = theme(env.h.cwd, name, over);
            const sp = spawner(engineOk);
            const r = await env.run(['publish'], { spawn: sp.spawn, cwd: dir, env: e });
            assert.equal(r.code, 1, name);
            assert.match(r.err, /ETHEME/, name);
            assert.match(r.err, message, name);
            assert.equal(sp.publishes().length, 0, name);
        }
    });
});

test('checkThemeFiles: negations, hidden files and globs', () => {
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'qd-files-'));
    try {
        const made = scaffoldSiteTheme({ name: 'glob', title: 'G', description: 'd', author: 'a', packageName: 'glob-qodalis-site-theme', withScript: false }, dir);
        fs.writeFileSync(path.join(made.dir, '.env'), 'SECRET=1');
        fs.writeFileSync(path.join(made.dir, 'old.zip'), 'zip');
        const roots = ['theme.json', 'screenshots', 'assets', 'css', 'blocks', 'parts', 'pages'];
        assert.deepEqual(checkThemeFiles({ files: roots }, made.dir), []);
        assert.deepEqual(checkThemeFiles({ files: ['theme.json', 'screenshots/*.png', 'assets/**', 'css/*.css', 'blocks/*.html', 'parts', 'pages'] }, made.dir), []);
        assert.equal(checkThemeFiles({ files: [...roots, '!css/theme.css'] }, made.dir).length, 1, 'a negated file is left out');
        const star = checkThemeFiles({ files: ['*'] }, made.dir).map((p) => p.message);
        assert.equal(star.length, 2, '"*" is not a theme root, and it would pack .env and the .zip');
        assert.match(star[1], /packs \.env, \.gitignore, old\.zip/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('publish with the real engine: a clean scaffold is published; a broken one is refused with the engine\'s file and line', needEngine, async () => {
    await withStore({}, async (env) => {
        env.signIn({ claims: [claim('@ada')] });
        const e = { QODALIS_REGISTRY: env.store.url, QD_SITE_ENGINE: engine };
        const dir = theme(env.h.cwd);
        const ok = spawner({ real: true });
        const done = await env.run(['publish'], { spawn: ok.spawn, cwd: dir, env: e });
        assert.equal(done.code, 0, done.err);
        assert.equal(ok.publishes().length, 1);
        fs.rmSync(path.join(dir, 'css'), { recursive: true });
        const css = path.join(dir, 'css');
        fs.mkdirSync(css);
        fs.writeFileSync(path.join(css, 'theme.css'), '@import "https://evil.example/x.css";\n');
        const bad = spawner({ real: true });
        const refused = await env.run(['publish'], { spawn: bad.spawn, cwd: dir, env: e });
        assert.equal(refused.code, 1);
        assert.match(refused.err, /ETHEME.*\n {2}- css\/theme\.css:1: /);
        assert.equal(bad.publishes().length, 0);
    });
});

test('npx runs the engine range the theme asks for (theme.json engine, else package.json), and the doctor says which', async () => {
    await withStore({}, async (env) => {
        const dir = theme(env.h.cwd);
        const e = { QODALIS_REGISTRY: env.store.url };
        const run = async () => {
            const calls: Call[] = [];
            const spawn = async (command: string, args: string[], options?: SpawnOptions): Promise<SpawnResult> => {
                calls.push({ command, args, options });
                return command === 'npx' ? { code: 0, stdout: `${OK_LINE}\n`, stderr: '' } : { code: 0, stdout: '', stderr: '' };
            };
            const r = await env.run(['doctor'], { spawn, cwd: dir, env: e });
            return { r, spec: calls.find((c) => c.command === 'npx')?.args[1] };
        };
        const manifest = path.join(dir, 'theme.json');
        const original = JSON.parse(fs.readFileSync(manifest, 'utf-8'));
        fs.writeFileSync(manifest, JSON.stringify({ ...original, engine: '~3.2.0' }));
        const first = await run();
        assert.equal(first.spec, '@qodalis/site-engine@~3.2.0');
        assert.match(first.r.out, /npx @qodalis\/site-engine@~3\.2\.0/);
        // without `engine` the package.json dependency is used
        const { engine: _drop, ...rest } = original;
        fs.writeFileSync(manifest, JSON.stringify(rest));
        const pkgFile = path.join(dir, 'package.json');
        const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf-8'));
        fs.writeFileSync(pkgFile, JSON.stringify({ ...pkg, devDependencies: { '@qodalis/site-engine': '^3.4.0' } }));
        assert.equal((await run()).spec, '@qodalis/site-engine@^3.4.0');
        // an unusable range (an option, shell characters) falls back to qd's own range, never to latest
        fs.writeFileSync(pkgFile, JSON.stringify({ ...pkg, devDependencies: { '@qodalis/site-engine': '--registry=http://evil; x' } }));
        assert.equal((await run()).spec, '@qodalis/site-engine@^3.1.0');
    });
});

test('publish checks the packed tarball and publishes that same file: a prepack that adds a forbidden file is caught', async () => {
    await withStore({}, async (env) => {
        env.signIn({ claims: [claim('@ada')] });
        const dir = theme(env.h.cwd);
        const engineDir = fakeEngine(env.h.root);
        const bin = path.join(engineDir, 'dist', 'bin.js');
        const e = { QODALIS_REGISTRY: env.store.url, QD_SITE_ENGINE: engineDir };
        // the folder is clean, the packed copy is not (a prepack script wrote into it): the engine's second answer is an error
        const bad = spawner({
            engines: [{ stdout: `${OK_LINE}\n` }, { code: 1, stderr: 'error js/injected.js unknown_file: This file is not part of a theme package.\n1 error, 0 warnings\n' }],
            prepack: (pkg) => fs.writeFileSync(path.join(pkg, 'injected.js'), 'x'),
        });
        const refused = await env.run(['publish', '--yes'], { spawn: bad.spawn, cwd: dir, env: e });
        assert.equal(refused.code, 1);
        assert.match(refused.err + refused.out, /unknown_file/);
        assert.equal(bad.publishes().length, 0);
        assert.equal(bad.engineRuns().length, 2, 'the folder and the packed files are both checked');
        // the second check runs on the unpacked tarball, with the engine of the theme folder
        assert.notEqual(bad.engineRuns()[1].args[bad.engineRuns()[1].args.length - 1], dir);
        assert.equal(bad.engineRuns()[1].args[0], bin, 'the engine of the theme is used on the unpacked copy');
        // and a clean tarball is what npm publishes, by file name, not the folder
        const good = spawner({ engines: [{ stdout: `${OK_LINE}\n` }] });
        const ok = await env.run(['publish', '--yes'], { spawn: good.spawn, cwd: dir, env: e });
        assert.equal(ok.code, 0, ok.err);
        const publish = good.publishes()[0];
        assert.match(publish.args[1], /ada-site-theme-harbor-1\.0\.0\.tgz$/);
        assert.equal(publish.args.includes('--access'), true);
        assert.equal(fs.existsSync(publish.args[1]), false, 'the temporary folder is removed afterwards');
    });
});

test('publish refuses a tarball whose name or version differs from the folder (a script rewrote package.json)', async () => {
    await withStore({}, async (env) => {
        env.signIn({ claims: [claim('@ada')] });
        const dir = theme(env.h.cwd);
        const e = { QODALIS_REGISTRY: env.store.url, QD_SITE_ENGINE: fakeEngine(env.h.root) };
        const sp = spawner({
            engines: [{ stdout: `${OK_LINE}\n` }],
            prepack: (pkg) => {
                const file = path.join(pkg, 'package.json');
                fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf-8')), version: '9.9.9' }));
            },
        });
        const r = await env.run(['publish', '--yes'], { spawn: sp.spawn, cwd: dir, env: e });
        assert.equal(r.code, 1);
        assert.match(r.err + r.out, /changed package\.json/);
        assert.equal(sp.publishes().length, 0);
    });
});
