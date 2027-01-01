import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { transformSync } from 'esbuild';
import { scaffoldConsolePlugin } from '../src/scaffold/console';
import type { ConsoleAnswers } from '../src/scaffold/names';
import { checkPackageDir, errorsOf } from '../src/publish/manifest';

const answers = (over: Partial<ConsoleAnswers> = {}): ConsoleAnswers => ({
    name: 'kanban',
    description: 'Boards for the team',
    packageName: '@acme/console-kanban',
    title: 'Kanban',
    icon: '📋',
    ...over,
});

function withTmp<T>(fn: (cwd: string) => T): T {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-console-'));
    try {
        return fn(cwd);
    } finally {
        fs.rmSync(cwd, { recursive: true, force: true });
    }
}

const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf-8'));
const HOSTILE = `Quote ' " back\\slash \${evil} \`tick\` </script><!-- --> line\u2028sep\u2029par *star* [x](y) # h | t\nnew & <b>`;

/** Every file must parse: TS/TSX/JS with esbuild, JSON with JSON.parse. */
function assertParses(dir: string, files: string[]) {
    for (const file of files) {
        const text = fs.readFileSync(path.join(dir, file), 'utf-8');
        if (file.endsWith('.json')) JSON.parse(text);
        else if (/\.(tsx|ts)$/.test(file))
            transformSync(text, {
                loader: file.endsWith('x') ? 'tsx' : 'ts',
                jsx: 'automatic',
            });
        else if (file.endsWith('.js')) transformSync(text, { loader: 'js' });
    }
}

test('writes the project: file list, package.json block, scripts and referenced files', () => {
    withTmp((cwd) => {
        const r = scaffoldConsolePlugin(answers(), cwd);
        assert.equal(r.dir, path.join(cwd, 'qodalis-console-kanban'));
        assert.deepEqual(r.updated, []);
        assert.deepEqual([...r.files].sort(), [
            '.gitignore',
            'AGENTS.md',
            'README.md',
            'package.json',
            'pnpm-workspace.yaml',
            'postcss.config.js',
            'src/Page.tsx',
            'src/index.tsx',
            'src/messages.ts',
            'src/page.test.tsx',
            'src/styles.css',
            'tailwind.config.js',
            'tsconfig.json',
            'vite.config.ts',
        ]);
        for (const file of r.files)
            assert.ok(fs.existsSync(path.join(r.dir, file)), file);

        const pkg = readJson(path.join(r.dir, 'package.json'));
        assert.equal(pkg.name, '@acme/console-kanban');
        assert.equal(pkg.version, '0.0.1');
        assert.equal(pkg.description, 'Boards for the team');
        assert.equal(pkg.license, 'MIT');
        assert.equal(pkg.private, undefined);
        assert.deepEqual(pkg.files, ['dist']);
        assert.ok(pkg.keywords.includes('qodalis-console-plugin'));
        assert.deepEqual(Object.keys(pkg.scripts).sort(), [
            'build',
            'test',
            'typecheck',
        ]);
        assert.match(
            pkg.devDependencies['@qodalis/console-kit'],
            /^\^3\.8\.0$/,
        );
        assert.deepEqual(pkg.qodalis, {
            kind: 'console',
            consoleApi: 2,
            title: 'Kanban',
            icon: '📋',
            extension: { js: 'dist/extension.js', css: 'dist/extension.css' },
        });
        assert.equal(pkg.qodalis.publisher, undefined);

        // every file the manifest or scripts refer to exists, or is a build output
        const outputs = new Set(['dist/extension.js', 'dist/extension.css']);
        const referenced = [
            pkg.qodalis.extension.js,
            pkg.qodalis.extension.css,
            ...Object.values<string>(pkg.exports)
                .filter((v) => v.startsWith('./'))
                .map((v) => v.slice(2)),
            'vite.config.ts',
            'tsconfig.json',
        ];
        for (const file of referenced)
            assert.ok(
                outputs.has(file) || fs.existsSync(path.join(r.dir, file)),
                file,
            );
        assert.match(
            fs.readFileSync(path.join(r.dir, 'vite.config.ts'), 'utf-8'),
            /extension\.js/,
        );
        assert.match(
            fs.readFileSync(path.join(r.dir, 'vite.config.ts'), 'utf-8'),
            /extension\.css/,
        );

        // built for the shared runtime: the plugin with the page id, no bundled React or kit defines
        const vite = fs.readFileSync(path.join(r.dir, 'vite.config.ts'), 'utf-8');
        assert.match(vite, /from '@qodalis\/console-kit\/vite'/);
        assert.match(vite, /qodalisConsoleRuntime\(\{ ids: \['kanban'\] \}\)/);
        assert.doesNotMatch(vite, /__QD_EXTENSION_IDS__|__QD_HOSTED_EDITOR__/);
        const tailwind = fs.readFileSync(path.join(r.dir, 'tailwind.config.js'), 'utf-8');
        assert.match(tailwind, /important: extensionScope\('kanban'\)/);

        assertParses(r.dir, r.files);
        const readme = fs.readFileSync(path.join(r.dir, 'README.md'), 'utf-8');
        for (const needle of [
            'qd login',
            'qd publish --dry-run',
            'consoleApi',
            'serverPackages',
            'https://console.qodalis.com/docs/console',
        ])
            assert.ok(readme.includes(needle), needle);
        assert.ok(
            fs
                .readFileSync(path.join(r.dir, 'AGENTS.md'), 'utf-8')
                .includes('@qodalis/console-kit'),
        );
    });
});

test('the manifest passes the publish checks once dist/extension.js exists', () => {
    withTmp((cwd) => {
        const r = scaffoldConsolePlugin(answers(), cwd);
        const pkg = readJson(path.join(r.dir, 'package.json'));
        fs.mkdirSync(path.join(r.dir, 'dist'));
        fs.writeFileSync(
            path.join(r.dir, 'dist', 'extension.js'),
            'export default {};',
        );
        fs.writeFileSync(path.join(r.dir, 'dist', 'extension.css'), '');
        const report = checkPackageDir(pkg, r.dir);
        assert.equal(report.kind, 'console');
        assert.deepEqual(errorsOf(report), []);
    });
});

test('hostile description and title break no file', () => {
    withTmp((cwd) => {
        const r = scaffoldConsolePlugin(
            answers({ description: HOSTILE, title: HOSTILE }),
            cwd,
        );
        assertParses(r.dir, r.files);
        const pkg = readJson(path.join(r.dir, 'package.json'));
        assert.equal(pkg.description, HOSTILE);
        assert.equal(pkg.qodalis.title, HOSTILE);

        // the page's texts round-trip through the TypeScript source
        const messages = transformSync(
            fs.readFileSync(path.join(r.dir, 'src/messages.ts'), 'utf-8'),
            { loader: 'ts', format: 'cjs' },
        ).code;
        const captured: Array<{ en: Record<string, string> }> = [];
        const module_ = { exports: {} as Record<string, unknown> };
        new Function('module', 'exports', 'require', messages)(
            module_,
            module_.exports,
            (id: string) => {
                assert.equal(id, '@qodalis/console-kit');
                return {
                    defineMessages: (m: { en: Record<string, string> }) => (
                        captured.push(m),
                        m
                    ),
                };
            },
        );
        assert.equal(captured[0].en.title, HOSTILE);
        assert.equal(captured[0].en.subtitle, HOSTILE);

        const source = fs.readFileSync(
            path.join(r.dir, 'src/messages.ts'),
            'utf-8',
        );
        assert.ok(
            !source.includes(String.fromCharCode(0x2028)) &&
                !source.includes(String.fromCharCode(0x2029)),
            'no raw line separators in TS',
        );
        // Markdown: one line, no raw HTML or link syntax from the input
        const readme = fs.readFileSync(path.join(r.dir, 'README.md'), 'utf-8');
        assert.ok(!readme.includes('</script>'));
        assert.ok(!readme.includes('<b>'));
        assert.ok(!readme.includes('[x](y)'));
    });
});

test('an existing folder is EEXIST and left untouched', () => {
    withTmp((cwd) => {
        const dir = path.join(cwd, 'qodalis-console-kanban');
        fs.mkdirSync(dir);
        fs.writeFileSync(path.join(dir, 'keep.txt'), 'x');
        assert.throws(
            () => scaffoldConsolePlugin(answers(), cwd),
            (e: { code?: string }) => e.code === 'EEXIST',
        );
        assert.deepEqual(fs.readdirSync(dir), ['keep.txt']);
    });
});

test('the package name is the one given (names.ts never hands over a reserved one)', () => {
    withTmp((cwd) => {
        const r = scaffoldConsolePlugin(
            answers({
                name: 'data-sync',
                packageName: 'data-sync-qodalis-console',
            }),
            cwd,
        );
        assert.equal(
            readJson(path.join(r.dir, 'package.json')).name,
            'data-sync-qodalis-console',
        );
        assert.ok(r.dir.endsWith('qodalis-console-data-sync'));
    });
});
