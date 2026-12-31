import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { withHarness } from './helpers';
import { engineForTests } from './helpers/site-engine';
import { runThemeCheck } from '../src/site-theme/engine';
import { scaffoldSiteTheme } from '../src/scaffold/site-theme';
import { defaultSpawn } from '../src/deps';
import { checkPackageDir, errorsOf, warningsOf } from '../src/publish/manifest';

const engine = engineForTests();
const needEngine = { skip: engine ? false : 'the built site engine is not available (set QD_SITE_ENGINE)' };

const files = (dir: string, base = dir): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name))]));

test('init --kind site-theme writes the theme, the package and the cover', async () => {
    await withHarness({}, async (h) => {
        const r = await h.exec(['init', 'harbor', '--kind', 'site-theme', '--scope', 'acme', '--description', 'A calm theme', '--no-install', '--json']);
        assert.equal(r.code, 0, r.err);
        const doc = JSON.parse(r.out);
        assert.equal(doc.kind, 'site-theme');
        assert.equal(doc.package, '@acme/site-theme-harbor');
        assert.equal(doc.author, 'acme');
        const dir = path.join(h.cwd, 'qodalis-site-theme-harbor');
        assert.deepEqual(files(dir).sort(), ['.gitignore', 'README.md', 'blocks/note.html', 'css/theme.css', 'package.json', 'pages/home.json', 'parts/footer.json', 'parts/header.json', 'screenshots/cover.png', 'theme.json']);
        const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8'));
        assert.equal(pkg.qodalis.kind, 'site-theme');
        assert.deepEqual(pkg.keywords, ['qodalis-site-theme']);
        assert.deepEqual(Object.keys(pkg.scripts), ['check', 'pack', 'preview']);
        assert.equal(pkg.devDependencies['@qodalis/site-engine'], '^3.1.0');
        const theme = JSON.parse(fs.readFileSync(path.join(dir, 'theme.json'), 'utf-8'));
        assert.equal(theme.id, 'harbor');
        assert.equal(theme.version, pkg.version);
        assert.equal(theme.blocks[0].type, 'harbor:note');
        const cover = fs.readFileSync(path.join(dir, 'screenshots/cover.png'));
        assert.equal(cover.readUInt32BE(16), 1600);
        assert.equal(cover.readUInt32BE(20), 1000);
        // the package.json passes qd's own manifest checks
        const report = checkPackageDir(pkg, dir);
        assert.equal(report.kind, 'site-theme');
        assert.deepEqual(report.problems, []);
    });
});

test('--with-script adds the script and links it; the author and unscoped names follow the flags', async () => {
    await withHarness({}, async (h) => {
        const r = await h.exec(['init', 'my-theme', '--kind', 'site-theme', '--with-script', '--author', 'Jane Doe', '--no-install', '--json']);
        assert.equal(r.code, 0, r.err);
        const doc = JSON.parse(r.out);
        assert.equal(doc.package, 'my-theme-qodalis-site-theme');
        assert.equal(doc.withScript, true);
        const dir = doc.dir;
        const theme = JSON.parse(fs.readFileSync(path.join(dir, 'theme.json'), 'utf-8'));
        assert.deepEqual(theme.js, ['js/theme.js']);
        assert.equal(theme.author, 'Jane Doe');
        assert.ok(fs.existsSync(path.join(dir, 'js/theme.js')));
        assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8')).files.includes('js'));
        assert.match(fs.readFileSync(path.join(dir, 'blocks/note.html'), 'utf-8'), /data-note-close/);
    });
});

test('names are validated and --platform stays invalid', async () => {
    await withHarness({}, async (h) => {
        for (const [argv, message] of [
            [['init', 'x', '--kind', 'site-theme'], /invalid theme name "x"/],
            [['init', 'Bad_Name', '--kind', 'site-theme'], /invalid theme name/],
            [['init', 'harbor', '--kind', 'site-theme', '--platform', 'node'], /--platform is not valid for site themes/],
            [['init', 'harbor', '--kind', 'site-theme', '--template', 'command'], /--template is not valid/],
            [['init', 'harbor', '--kind', 'site-theme', '--scope', 'qodalis'], /reserved|qodalis/i],
            [['init', 'harbor', '--with-script'], /only valid with --kind site-theme/],
            [['init', 'harbor', '--kind', 'console', '--author', 'x'], /only valid for site themes/],
        ] as [string[], RegExp][]) {
            const r = await h.exec(argv);
            assert.notEqual(r.code, 0, argv.join(' '));
            assert.match(r.err, message, argv.join(' '));
        }
        assert.deepEqual(fs.readdirSync(h.cwd), []);
    });
});

test('a terminal run without a name asks for everything', async () => {
    const answers: string[] = [];
    await withHarness(
        {
            isTTY: true,
            stdinTTY: true,
            prompt: {
                select: (async () => 'site-theme') as never,
                input: (async (o: { message: string; default?: string }) => {
                    answers.push(o.message);
                    return /Theme id/.test(o.message) ? 'quay' : /scope/.test(o.message) ? '-' : (o.default ?? 'x');
                }) as never,
                confirm: (async () => false) as never,
            },
        },
        async (h) => {
            const r = await h.exec(['init', '--no-install'], { env: {} });
            assert.equal(r.code, 0, r.err);
            assert.ok(fs.existsSync(path.join(h.cwd, 'qodalis-site-theme-quay', 'theme.json')));
            assert.ok(answers.some((m) => /Author/.test(m)));
        },
    );
});

test('the scaffold passes the real engine check with 0 errors and 0 warnings', needEngine, async () => {
    await withHarness({ env: { QD_SITE_ENGINE: engine } }, async (h) => {
        for (const withScript of [false, true]) {
            const made = scaffoldSiteTheme({ name: withScript ? 'with-js' : 'plain', title: 'A "Quoted" <Theme> & more', description: 'Quote " and \\ and </script>', author: 'Jane "J" Doe', packageName: '@acme/site-theme-x', withScript }, h.cwd);
            const ctx = { env: { QD_SITE_ENGINE: engine }, cwd: h.cwd, deps: { spawn: (await import('../src/deps')).defaultSpawn } } as never;
            const check = await runThemeCheck(ctx, made.dir);
            assert.deepEqual(check.issues, [], `${withScript ? 'with' : 'without'} script: ${check.summary}`);
            assert.equal(check.ok, true, JSON.stringify(check));
            assert.deepEqual([errorsOf(checkPackageDir(JSON.parse(fs.readFileSync(path.join(made.dir, 'package.json'), 'utf-8')), made.dir)).length, warningsOf(checkPackageDir(JSON.parse(fs.readFileSync(path.join(made.dir, 'package.json'), 'utf-8')), made.dir)).length], [0, 0]);
        }
    });
});

test('the scaffold\'s preview script works: the theme builds to a folder with its home page and the kitchen sink', needEngine, async () => {
    await withHarness({}, async (h) => {
        const made = scaffoldSiteTheme({ name: 'viewable', title: 'Viewable', description: 'd', author: 'a', packageName: 'viewable-qodalis-site-theme', withScript: true }, h.cwd);
        const pkg = JSON.parse(fs.readFileSync(path.join(made.dir, 'package.json'), 'utf-8'));
        // the script is `site-engine theme preview . --out .preview`: run the same arguments with the engine under test
        const [bin, ...rest] = pkg.scripts.preview.split(' ');
        assert.equal(bin, 'site-engine');
        const run = await defaultSpawn('node', [path.join(engine as string, 'dist', 'bin.js'), ...rest], { cwd: made.dir });
        assert.equal(run.code, 0, run.stderr);
        const home = fs.readFileSync(path.join(made.dir, '.preview', 'index.html'), 'utf-8');
        assert.match(home, /Welcome to Viewable/);
        assert.match(home, /A note from the theme/);
        assert.ok(fs.existsSync(path.join(made.dir, '.preview', 'kitchen-sink', 'index.html')));
        // .preview is hidden: the theme check and the package ignore it
        const check = await runThemeCheck({ env: { QD_SITE_ENGINE: engine }, cwd: h.cwd, deps: { spawn: defaultSpawn } } as never, made.dir);
        assert.deepEqual(check.issues, []);
    });
});
