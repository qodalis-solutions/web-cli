import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { withHarness } from './helpers';
import { checkPackageDir, errorsOf } from '../src/publish/manifest';

const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf-8'));

function fakeMonorepo(root: string): void {
    fs.mkdirSync(path.join(root, 'packages', 'plugins'), { recursive: true });
    fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n  - 'packages/plugins/*'\n");
    fs.writeFileSync(path.join(root, 'tsconfig.base.json'), JSON.stringify({ compilerOptions: { paths: { '@qodalis/cli-core': ['./dist/core'] } } }, null, 2));
    fs.writeFileSync(path.join(root, 'angular.json'), JSON.stringify({ projects: {} }, null, 2));
}

test('init standalone, non-interactive: files, valid package.json with the store keyword', async () => {
    await withHarness({}, async (h) => {
        const r = await h.exec(['init', 'weather', '--description', 'Weather forecasts', '--no-install']);
        assert.equal(r.code, 0, r.err);
        const dir = path.join(h.cwd, 'qodalis-cli-weather');
        for (const file of ['package.json', 'tsup.config.ts', 'tsconfig.json', 'README.md', 'AGENTS.md', '.gitignore', 'pnpm-workspace.yaml', 'src/public-api.ts', 'src/cli-entrypoint.ts', 'src/lib/version.ts', 'src/lib/index.ts', 'src/lib/processors/cli-weather-command-processor.ts', 'src/tests/index.spec.ts']) {
            assert.ok(fs.existsSync(path.join(dir, file)), file);
        }
        const pkg = readJson(path.join(dir, 'package.json'));
        assert.equal(pkg.name, 'weather-qodalis-plugin');
        assert.equal(pkg.description, 'Weather forecasts');
        assert.ok(pkg.keywords.includes('qodalis-cli-plugin'));
        assert.equal(pkg.qodalis.apiVersion, 3);
        assert.match(fs.readFileSync(path.join(dir, 'src/lib/version.ts'), 'utf-8'), /API_VERSION = 3;/);
        assert.match(fs.readFileSync(path.join(dir, 'src/public-api.ts'), 'utf-8'), /apiVersion: API_VERSION/);
        assert.match(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf-8'), /from '@qodalis\/cli-testing'/);
        assert.match(pkg.unpkg, /\.js$/, 'the store reads the bundle from unpkg/umd/main');
        assert.match(fs.readFileSync(path.join(dir, 'src/lib/processors/cli-weather-command-processor.ts'), 'utf-8'), /CliWeatherCommandProcessor/);
        const processor = fs.readFileSync(path.join(dir, 'src/lib/processors/cli-weather-command-processor.ts'), 'utf-8');
        assert.match(processor, /module: '(shell|settings|files|text|network|encoding|generators|datetime|browser|system|server|productivity|games)' satisfies CliCommandCategory/, 'a help category (the check in the monorepo needs one)');
        assert.match(r.out, /created package\.json/);
        assert.match(r.out, /qd login/);
        assert.match(r.out, /qd publish/);
        assert.match(r.out, /https:\/\/cli\.qodalis\.com\/docs\/publishing-plugins/);
        assert.ok(h.spawned.every((s) => !(s.args[0] === 'install')), '--no-install never installs');
    });
});

test('init takes --name/-n, -d and -p and a positional name; the positional and --name must agree', async () => {
    await withHarness({}, async (h) => {
        const r = await h.exec(['init', '-n', 'kanban', '-d', 'Boards', '-p', 'Board', '--no-install', '--json']);
        assert.equal(r.code, 0, r.err);
        const doc = JSON.parse(r.out);
        assert.equal(doc.name, 'kanban');
        assert.equal(doc.package, 'kanban-qodalis-plugin');
        assert.equal(doc.scope, null);
        assert.equal(doc.monorepo, false);
        assert.ok(doc.files.includes('package.json'));
        assert.ok(fs.existsSync(path.join(doc.dir, 'src/lib/processors/cli-kanban-command-processor.ts')));
        assert.match(fs.readFileSync(path.join(doc.dir, 'src/lib/processors/cli-kanban-command-processor.ts'), 'utf-8'), /CliBoardCommandProcessor/);
        const clash = await h.exec(['create', 'a', '--name', 'b', '--no-install']);
        assert.equal(clash.code, 2);
    });
});

test('init --json prints one document and nothing else; --quiet prints no file list', async () => {
    await withHarness({}, async (h) => {
        const json = await h.exec(['init', 'one', '--no-install', '--json']);
        assert.equal(json.err, '');
        assert.doesNotThrow(() => JSON.parse(json.out));
        const quiet = await h.exec(['init', 'two', '--no-install', '--quiet']);
        assert.equal(quiet.code, 0);
        assert.equal(quiet.out, '');
    });
});

test('init installs dependencies unless --no-install, with pnpm when available else npm', async () => {
    await withHarness({}, async (h) => {
        await h.exec(['init', 'inst']);
        const install = h.spawned.find((s) => s.args[0] === 'install');
        assert.equal(install?.command, 'npm', 'the fake pnpm --version fails, so npm');
        assert.equal(install?.cwd, path.join(h.cwd, 'qodalis-cli-inst'));
        const failing = await h.exec(['init', 'bad'], { spawn: async (_c, args) => ({ code: args[0] === 'install' ? 1 : 0, stdout: '', stderr: '' }) });
        assert.equal(failing.code, 0, 'a failed install is a warning: the project exists');
        assert.match(failing.err, /warn.*pnpm install failed \(exit 1\).*cd .*qodalis-cli-bad && pnpm install/);
        assert.doesNotMatch(failing.err, /EINSTALL/);
        assert.match(failing.out, /\d\. pnpm install/, 'the next steps include the install command');
        assert.ok(fs.existsSync(path.join(h.cwd, 'qodalis-cli-bad', 'package.json')));
    });
});

test('init refuses an existing directory (EEXIST) and invalid names (EUSAGE)', async () => {
    await withHarness({}, async (h) => {
        fs.mkdirSync(path.join(h.cwd, 'qodalis-cli-taken'));
        const exists = await h.exec(['init', 'taken', '--no-install']);
        assert.equal(exists.code, 1);
        assert.match(exists.err, /^qd error EEXIST: directory already exists: /);
        for (const bad of ['Weather', 'cli-weather', '1abc', 'a_b']) {
            const r = await h.exec(['init', bad, '--no-install']);
            assert.equal(r.code, 2, bad);
            assert.match(r.err, /invalid plugin name/);
        }
    });
});

test('init --kind web works; the other kinds are scaffolded by init-kinds.test.ts', async () => {
    await withHarness({}, async (h) => {
        assert.equal((await h.exec(['init', 'x', '--kind', 'web', '--no-install'])).code, 0);
    });
});

test('init without a name: prompts when interactive (injected prompts), fails with the flag to pass otherwise', async () => {
    const answers: Record<string, string> = { 'Plugin name': 'asked', Description: 'From prompt', Processor: 'Asked' };
    const asked: string[] = [];
    await withHarness(
        {
            isTTY: true,
            stdinTTY: true,
            prompt: {
                select: async () => 'web',
                input: async (o) => {
                    if (o.message.startsWith('npm scope')) return '';
                    asked.push(o.message);
                    const key = Object.keys(answers).find((k) => o.message.startsWith(k))!;
                    const value = answers[key];
                    if (o.validate) assert.equal(o.validate(value), true);
                    return value;
                },
            },
        },
        async (h) => {
            const r = await h.exec(['init', '--no-install']);
            assert.equal(r.code, 0, r.err);
            assert.equal(asked.length, 3);
            assert.equal(JSON.parse(fs.readFileSync(path.join(h.cwd, 'qodalis-cli-asked', 'package.json'), 'utf-8')).description, 'From prompt');
        },
    );
    await withHarness({ isTTY: true, stdinTTY: true, env: { CI: 'true' } }, async (h) => {
        const r = await h.exec(['init']);
        assert.equal(r.code, 2);
        assert.match(r.err, /init <name>/);
    });
    await withHarness({}, async (h) => {
        assert.equal((await h.exec(['init'])).code, 2, 'no TTY: never prompts');
    });
});

test('the name prompt validates like the old scaffolder', async () => {
    await withHarness(
        {
            isTTY: true,
            stdinTTY: true,
            prompt: {
                select: async () => 'web',
                input: async (o) => {
                    if (o.message.startsWith('npm scope')) return '';
                    if (o.message.startsWith('Processor') && o.validate) {
                        assert.equal(o.validate('weather') === true, false);
                        assert.equal(o.validate('Bad Name') === true, false);
                        assert.equal(o.validate('Weather2'), true);
                    }
                    if (o.message.startsWith('Plugin name') && o.validate) {
                        assert.equal(o.validate(''), 'Plugin name is required');
                        assert.equal(o.validate('Foo'), 'Must be lowercase');
                        assert.equal(o.validate('a b'), 'Must not contain spaces');
                        assert.equal(o.validate('cli-a'), 'Do not prefix with "cli-" (added automatically)');
                        assert.equal(o.validate('9a'), 'Must start with a letter, only lowercase letters, numbers, and hyphens');
                        assert.equal(o.validate('ok-name'), true);
                        return 'ok-name';
                    }
                    return o.default ?? '';
                },
            },
        },
        async (h) => {
            assert.equal((await h.exec(['init', '--no-install'])).code, 0);
        },
    );
});

test('init inside the web-cli monorepo writes under packages/plugins and updates tsconfig.base.json and angular.json', async () => {
    await withHarness({}, async (h) => {
        fakeMonorepo(h.root);
        const sub = path.join(h.root, 'packages', 'plugins');
        const r = await h.exec(['init', 'shiny', '--json'], { cwd: sub });
        assert.equal(r.code, 0, r.err);
        const doc = JSON.parse(r.out);
        assert.equal(doc.monorepo, true);
        assert.equal(doc.dir, path.join(h.root, 'packages', 'plugins', 'shiny'));
        for (const file of ['project.json', 'tsconfig.spec.json', 'package.json', 'src/public-api.ts']) assert.ok(fs.existsSync(path.join(doc.dir, file)), file);
        for (const file of ['.gitignore', 'pnpm-workspace.yaml', 'AGENTS.md']) assert.ok(!fs.existsSync(path.join(doc.dir, file)), `no ${file} in the monorepo`);
        assert.deepEqual(readJson(path.join(h.root, 'tsconfig.base.json')).compilerOptions.paths['@qodalis/cli-shiny'], ['./dist/shiny']);
        const angular = readJson(path.join(h.root, 'angular.json'));
        assert.equal(angular.projects.shiny.root, 'packages/plugins/shiny');
        assert.equal(angular.projects.shiny.architect.test.builder, '@angular-devkit/build-angular:karma');
        assert.equal(readJson(path.join(doc.dir, 'package.json')).dependencies['@qodalis/cli-core'], 'workspace:*');
        assert.equal(readJson(path.join(doc.dir, 'package.json')).name, '@qodalis/cli-shiny');
        assert.equal(doc.package, '@qodalis/cli-shiny');
        assert.equal(doc.scope, '@qodalis');
        assert.equal(h.spawned.length, 0, 'no install in the monorepo');
    });
});

test('monorepo init prints the monorepo next steps', async () => {
    await withHarness({}, async (h) => {
        fakeMonorepo(h.root);
        const r = await h.exec(['init', 'nx1'], { cwd: h.root });
        assert.match(r.out, /Detected web-cli monorepo at: /);
        assert.match(r.out, /pnpm nx build nx1/);
        assert.match(r.out, /pnpm nx test nx1/);
    });
});

const pkgOf = (dir: string) => readJson(path.join(dir, 'package.json'));
const dirOf = (h: { cwd: string }, name: string) => path.join(h.cwd, `qodalis-cli-${name}`);

test('--scope with or without @ gives @scope/cli-<name>; the folder keeps qodalis-cli-<name>', async () => {
    await withHarness({}, async (h) => {
        const a = await h.exec(['init', 'one', '--scope', 'acme', '--no-install', '--json']);
        assert.equal(a.code, 0, a.err);
        assert.equal(JSON.parse(a.out).package, '@acme/cli-one');
        assert.equal(JSON.parse(a.out).scope, '@acme');
        const b = await h.exec(['init', 'two', '--scope', '@Acme', '--no-install']);
        assert.equal(b.code, 0, b.err);
        assert.equal(pkgOf(dirOf(h, 'two')).name, '@acme/cli-two');
        assert.equal(pkgOf(dirOf(h, 'one')).name, '@acme/cli-one');
    });
});

test('--scope @qodalis and bad scopes are EUSAGE; --package validates and rejects reserved names', async () => {
    await withHarness({}, async (h) => {
        for (const bad of ['@qodalis', 'qodalis']) {
            const r = await h.exec(['init', 'x', '--scope', bad, '--no-install']);
            assert.equal(r.code, 2, bad);
            assert.match(r.err, /reserved/);
            assert.match(r.err, /your own scope/);
        }
        for (const bad of ['Acme Inc', '@a/b', '@']) assert.equal((await h.exec(['init', 'x', '--scope', bad, '--no-install'])).code, 2, bad);
        for (const bad of ['Foo', '@acme/', 'has space', '@qodalis/cli-x', 'qodalis', 'qodalis-cli-thing']) {
            const r = await h.exec(['init', 'x', '--package', bad, '--no-install']);
            assert.equal(r.code, 2, bad);
        }
        assert.match((await h.exec(['init', 'x', '--package', '@qodalis/cli-x', '--no-install'])).err, /reserved/);
        assert.equal(fs.readdirSync(h.cwd).length, 0, 'nothing was scaffolded');
    });
});

test('--package gives the exact name and wins over --scope', async () => {
    await withHarness({}, async (h) => {
        const r = await h.exec(['init', 'x', '--package', '@acme/foo', '--scope', 'other', '--no-install', '--json']);
        assert.equal(r.code, 0, r.err);
        const doc = JSON.parse(r.out);
        assert.equal(doc.package, '@acme/foo');
        assert.equal(doc.scope, '@acme');
        assert.equal(pkgOf(dirOf(h, 'x')).name, '@acme/foo');
        const bare = await h.exec(['init', 'y', '--package', 'my-plugin', '--no-install', '--json']);
        assert.equal(JSON.parse(bare.out).package, 'my-plugin');
        assert.equal(JSON.parse(bare.out).scope, null);
    });
});

test('an unscoped name that would be reserved is refused', async () => {
    await withHarness({}, async (h) => {
        const r = await h.exec(['init', 'qodalis-cli-x', '--no-install']);
        assert.equal(r.code, 2);
        assert.match(r.err, /reserved/);
    });
});

test('non-interactive runs never prompt and never call npm whoami', async () => {
    await withHarness({ isTTY: true, stdinTTY: true }, async (h) => {
        const r = await h.exec(['init', 'quiet', '--no-install']);
        assert.equal(r.code, 0, r.err);
        assert.equal(pkgOf(dirOf(h, 'quiet')).name, 'quiet-qodalis-plugin', 'a name on the command line means no questions');
        assert.ok(!h.spawned.some((s) => s.args[0] === 'whoami'));
    });
    await withHarness({ isTTY: true, stdinTTY: true, env: { CI: 'true' } }, async (h) => {
        assert.equal((await h.exec(['init', 'ci1', '--no-install'])).code, 0);
        assert.ok(!h.spawned.some((s) => s.args[0] === 'whoami'));
    });
    await withHarness({}, async (h) => {
        assert.equal((await h.exec(['init', 'notty', '--no-install'])).code, 0);
        assert.ok(!h.spawned.some((s) => s.args[0] === 'whoami'));
    });
});

function promptedHarness(scopeAnswer: string | ((o: { default?: string; validate?: (v: string) => true | string }) => string), asked: { default?: string; message: string }[] = []) {
    return {
        isTTY: true,
        stdinTTY: true,
        prompt: {
            select: async () => 'web',
            input: async (o: { message: string; default?: string; validate?: (v: string) => true | string }) => {
                if (o.message.startsWith('Plugin name')) return 'asked';
                if (o.message.startsWith('Description')) return 'From prompt';
                if (o.message.startsWith('Processor')) return 'Asked';
                asked.push({ message: o.message, default: o.default });
                return typeof scopeAnswer === 'function' ? scopeAnswer(o) : scopeAnswer;
            },
        },
    };
}

test('the scope prompt defaults to the npm user from whoami; the answer sets the scope', async () => {
    const asked: { default?: string; message: string }[] = [];
    await withHarness(promptedHarness((o) => o.default ?? '', asked), async (h) => {
        const r = await h.exec(['init', '--no-install'], { spawn: async (c, a) => ({ code: 0, stdout: c === 'npm' && a[0] === 'whoami' ? 'Jane\n' : '', stderr: '' }) });
        assert.equal(r.code, 0, r.err);
        assert.equal(asked.length, 1);
        assert.match(asked[0].message, /npm scope \(optional, e\.g\. @acme/);
        assert.equal(asked[0].default, '@jane');
        assert.equal(pkgOf(dirOf(h, 'asked')).name, '@jane/cli-asked');
    });
    await withHarness(promptedHarness('@team'), async (h) => {
        const r = await h.exec(['init', '--no-install'], { spawn: async () => ({ code: 0, stdout: 'jane\n', stderr: '' }) });
        assert.equal(r.code, 0, r.err);
        assert.equal(pkgOf(dirOf(h, 'asked')).name, '@team/cli-asked');
    });
});

test('the scope prompt: whoami failing or timing out gives no default; empty or "-" means unscoped; validation runs', async () => {
    const asked: { default?: string; message: string }[] = [];
    await withHarness(promptedHarness('', asked), async (h) => {
        const r = await h.exec(['init', '--no-install'], { spawn: async () => ({ code: 1, stdout: '', stderr: 'ENEEDAUTH' }) });
        assert.equal(r.code, 0, r.err);
        assert.equal(asked[0].default, undefined);
        assert.equal(pkgOf(dirOf(h, 'asked')).name, 'asked-qodalis-plugin');
    });
    await withHarness(promptedHarness('-'), async (h) => {
        await h.exec(['init', '--no-install'], { spawn: async () => ({ code: 0, stdout: 'jane', stderr: '' }) });
        assert.equal(pkgOf(dirOf(h, 'asked')).name, 'asked-qodalis-plugin');
    });
    await withHarness(promptedHarness('x'), async (h) => {
        const r = await h.exec(['init', '--no-install'], { spawn: async () => ({ code: 0, stdout: '', stderr: '' }) });
        assert.equal(r.code, 0, r.err);
    });
    await withHarness(
        promptedHarness((o) => {
            assert.equal(o.validate!(''), true);
            assert.equal(o.validate!('@acme'), true);
            assert.notEqual(o.validate!('@qodalis'), true);
            assert.notEqual(o.validate!('A B'), true);
            return '@acme';
        }),
        async (h) => {
            assert.equal((await h.exec(['init', '--no-install'])).code, 0);
        },
    );
});

test('npm whoami that never answers is given up after the timeout', async () => {
    const { npmUserScope } = await import('../src/scaffold/package-name');
    const started = Date.now();
    const scope = await npmUserScope(() => new Promise(() => undefined), 50);
    assert.equal(scope, undefined);
    assert.ok(Date.now() - started < 2000);
    assert.equal(await npmUserScope(async () => ({ code: 0, stdout: 'qodalis\n' })), undefined, 'the reserved scope is never suggested');
});

test('--scope or --package inside the web-cli monorepo is EUSAGE; the plugin stays @qodalis/cli-<name>', async () => {
    await withHarness({}, async (h) => {
        fakeMonorepo(h.root);
        for (const flag of [['--scope', 'acme'], ['--package', '@acme/x']]) {
            const r = await h.exec(['init', 'mono', ...flag], { cwd: h.root });
            assert.equal(r.code, 2);
            assert.match(r.err, /not valid inside the web-cli monorepo/);
        }
        assert.ok(!fs.existsSync(path.join(h.root, 'packages', 'plugins', 'mono')));
        const ok = await h.exec(['init', 'mono', '--json'], { cwd: h.root });
        assert.equal(JSON.parse(ok.out).package, '@qodalis/cli-mono');
        const files = ['package.json', 'README.md', 'src/public-api.ts', 'src/cli-entrypoint.ts'];
        const dir = path.join(h.root, 'packages', 'plugins', 'mono');
        for (const f of files) assert.match(fs.readFileSync(path.join(dir, f), 'utf-8'), /@qodalis\/cli-mono/, f);
    });
});

function allText(dir: string): Map<string, string> {
    const out = new Map<string, string>();
    const walk = (d: string) => {
        for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
            const full = path.join(d, entry.name);
            if (entry.isDirectory()) walk(full);
            else out.set(path.relative(dir, full), fs.readFileSync(full, 'utf-8'));
        }
    };
    walk(dir);
    return out;
}

test('the real package name appears everywhere and no stray @qodalis/cli-<name> is left', async () => {
    await withHarness({}, async (h) => {
        for (const [argv, expected] of [
            [['init', 'prop', '--scope', 'acme'], '@acme/cli-prop'],
            [['init', 'prop2', '--package', '@acme/fancy'], '@acme/fancy'],
            [['init', 'prop3'], 'prop3-qodalis-plugin'],
        ] as [string[], string][]) {
            assert.equal((await h.exec([...argv, '--no-install'])).code, 0);
            const name = argv[1];
            const files = allText(dirOf(h, name));
            for (const [file, text] of files) {
                assert.ok(!text.includes(`@qodalis/cli-${name}`), `${file} still names @qodalis/cli-${name}`);
                assert.ok(!/Qodalis Solutions|qodalis-solutions\/web-cli/.test(text) || file === 'AGENTS.md', `${file} claims Qodalis as author`);
            }
            for (const file of ['package.json', 'README.md', 'AGENTS.md', 'src/public-api.ts', 'src/cli-entrypoint.ts']) {
                assert.ok(files.get(file)!.includes(expected), `${file} lacks ${expected}`);
            }
            assert.match(files.get('README.md')!, new RegExp(`packages add ${expected.replace(/[/@.]/g, '\\$&')}`));
        }
    });
});

test('the generated manifest passes the store checks (only the missing bundle fails before a build)', async () => {
    await withHarness({}, async (h) => {
        for (const argv of [['init', 'm1'], ['init', 'm2', '--scope', 'acme'], ['init', 'm3', '--package', '@acme/m3']]) {
            assert.equal((await h.exec([...argv, '--no-install'])).code, 0);
            const dir = dirOf(h, argv[1]);
            const report = checkPackageDir(pkgOf(dir), dir);
            const errors = errorsOf(report);
            assert.deepEqual(errors.map((e) => e.field), ['unpkg'], JSON.stringify(errors));
            assert.match(errors[0].message, /does not exist/);
            assert.deepEqual(report.problems.filter((p) => p.level === 'warn'), [], 'no reserved-name warning');
            assert.equal(report.kind, 'web');
            assert.ok(pkgOf(dir).keywords.includes('qodalis-cli-plugin'));
            // with the bundle present the whole report is clean
            const bundle = path.join(dir, 'dist/umd/index.global.js');
            fs.mkdirSync(path.dirname(bundle), { recursive: true });
            fs.writeFileSync(bundle, '');
            assert.deepEqual(errorsOf(checkPackageDir(pkgOf(dir), dir)), []);
        }
    });
});

test('the next steps name the package manager and the build script the generated package.json has', async () => {
    const pnpm = { spawn: async () => ({ code: 0, stdout: '', stderr: '' }) };
    await withHarness({}, async (h) => {
        for (const [kind, folder] of [['web', 'qodalis-cli-w'], ['console', 'qodalis-console-c'], ['server', 'qodalis-server-plugin-s']] as const) {
            const withNpm = await h.exec(['init', kind[0], '--kind', kind]);
            const steps = (r: { out: string }) => r.out.slice(r.out.indexOf('Next steps'));
            assert.match(steps(withNpm), /npm run build/, `${kind}: npm`);
            assert.doesNotMatch(steps(withNpm), /tsup|pnpm /, kind);
            const withPnpm = await h.exec(['init', `${kind[0]}p`, '--kind', kind], pnpm);
            assert.match(steps(withPnpm), /pnpm build/, `${kind}: pnpm`);
            assert.doesNotMatch(steps(withPnpm), /tsup|npm run/, kind);
            const pkg = JSON.parse(fs.readFileSync(path.join(h.cwd, folder, 'package.json'), 'utf-8'));
            assert.ok(pkg.scripts.build, `${folder} has a build script`);
        }
    });
});

test('console and server projects ship pnpm-workspace.yaml allowing esbuild, like web projects', async () => {
    await withHarness({}, async (h) => {
        for (const [kind, folder] of [['console', 'qodalis-console-c'], ['server', 'qodalis-server-plugin-s'], ['web', 'qodalis-cli-w']] as const) {
            await h.exec(['init', kind[0], '--kind', kind, '--no-install']);
            const yaml = fs.readFileSync(path.join(h.cwd, folder, 'pnpm-workspace.yaml'), 'utf-8');
            assert.match(yaml, /allowBuilds:\s+esbuild: true/, kind);
        }
    });
});
