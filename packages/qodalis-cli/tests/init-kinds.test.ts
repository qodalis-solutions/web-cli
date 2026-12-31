import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { withHarness } from './helpers';
import { checkPackageDir, errorsOf } from '../src/publish/manifest';
import { deriveConsolePackageName, deriveDotnetPackageName, derivePythonPackageName, deriveServerPackageName, parsePlatforms, pythonModuleName } from '../src/scaffold/names';
import { isReservedPackageName } from '../src/scaffold/package-name';

const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf-8'));

/** package.json problems after pretending the build ran (creates the files the manifest names). */
function errorsAfterBuild(dir: string): string[] {
    const pkg = readJson(path.join(dir, 'package.json'));
    const files: string[] = [];
    const block = pkg.qodalis ?? {};
    if (block.extension) files.push(typeof block.extension === 'string' ? block.extension : block.extension.js, ...(block.extension.css ? [block.extension.css] : []));
    if (block.entry) files.push(block.entry);
    for (const file of files) {
        fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        fs.writeFileSync(path.join(dir, file), '// built\n');
    }
    return errorsOf(checkPackageDir(pkg, dir)).map((p) => `${p.field}: ${p.message}`);
}

test('init --kind console: folder, names, qodalis block, passes the publish checks after the build', async () => {
    await withHarness({}, async (h) => {
        const r = await h.exec(['init', 'kanban', '--kind', 'console', '--scope', 'acme', '--title', 'Kanban board', '--icon', '📋', '--description', 'Boards', '--no-install', '--json']);
        assert.equal(r.code, 0, r.err);
        const doc = JSON.parse(r.out);
        assert.equal(doc.kind, 'console');
        assert.equal(doc.package, '@acme/console-kanban');
        assert.equal(doc.scope, '@acme');
        assert.equal(path.basename(doc.dir), 'qodalis-console-kanban');
        const pkg = readJson(path.join(doc.dir, 'package.json'));
        assert.equal(pkg.name, '@acme/console-kanban');
        assert.ok(pkg.keywords.includes('qodalis-console-plugin'));
        assert.equal(pkg.qodalis.kind, 'console');
        assert.equal(pkg.qodalis.title, 'Kanban board');
        assert.equal(pkg.qodalis.icon, '📋');
        assert.ok(Number.isInteger(pkg.qodalis.consoleApi) && pkg.qodalis.consoleApi > 0);
        assert.deepEqual(errorsAfterBuild(doc.dir), []);
        assert.ok(h.spawned.every((s) => s.args[0] !== 'install'));
    });
});

test('init --kind console without a scope is <name>-qodalis-console; --package wins', async () => {
    await withHarness({}, async (h) => {
        const a = JSON.parse((await h.exec(['init', 'one', '--kind', 'console', '--no-install', '--json'])).out);
        assert.equal(a.package, 'one-qodalis-console');
        const b = JSON.parse((await h.exec(['init', 'two', '--kind', 'console', '--package', '@acme/my-page', '--no-install', '--json'])).out);
        assert.equal(b.package, '@acme/my-page');
    });
});

test('init --kind server: node only by default; the qodalis block passes the publish checks', async () => {
    await withHarness({}, async (h) => {
        const r = await h.exec(['init', 'kanban', '--kind', 'server', '--scope', 'acme', '--no-install', '--json']);
        assert.equal(r.code, 0, r.err);
        const doc = JSON.parse(r.out);
        assert.equal(path.basename(doc.dir), 'qodalis-server-plugin-kanban');
        assert.deepEqual(doc.platforms, ['node']);
        assert.equal(doc.package, '@acme/server-plugin-kanban');
        const pkg = readJson(path.join(doc.dir, 'package.json'));
        assert.ok(pkg.keywords.includes('qodalis-server-plugin'));
        assert.equal(pkg.qodalis.kind, 'server');
        assert.equal(pkg.qodalis.plugin, 'kanban');
        assert.equal(pkg.qodalis.platforms, undefined);
        assert.ok(!fs.existsSync(path.join(doc.dir, 'python')) && !fs.existsSync(path.join(doc.dir, 'dotnet')));
        assert.deepEqual(errorsAfterBuild(doc.dir), []);
    });
});

test('init --kind server --platform: repeatable and comma lists; node is always there and names the others', async () => {
    await withHarness({}, async (h) => {
        const r = await h.exec(['init', 'kanban', '--kind', 'server', '--scope', 'acme', '--platform', 'python', '--platform', 'dotnet', '--no-install', '--json']);
        assert.equal(r.code, 0, r.err);
        const doc = JSON.parse(r.out);
        assert.deepEqual(doc.platforms, ['node', 'python', 'dotnet']);
        assert.deepEqual(doc.packages, { node: '@acme/server-plugin-kanban', python: 'acme-qodalis-kanban', dotnet: 'Acme.Qodalis.Kanban' });
        const pkg = readJson(path.join(doc.dir, 'package.json'));
        assert.deepEqual(pkg.qodalis.platforms, { python: 'acme-qodalis-kanban', dotnet: 'Acme.Qodalis.Kanban' });
        assert.ok(fs.existsSync(path.join(doc.dir, 'python')) && fs.existsSync(path.join(doc.dir, 'dotnet')));
        assert.deepEqual(errorsAfterBuild(doc.dir), []);
        const csv = await h.exec(['init', 'other', '--kind', 'server', '--platform', 'node,python', '--no-install', '--json']);
        assert.deepEqual(JSON.parse(csv.out).platforms, ['node', 'python']);
        assert.equal(JSON.parse(csv.out).packages.python, 'other-qodalis-server-plugin');
    });
});

test('init installs the node dependencies of console and server projects unless --no-install', async () => {
    await withHarness({}, async (h) => {
        await h.exec(['init', 'a', '--kind', 'console']);
        const install = h.spawned.find((s) => s.args[0] === 'install');
        assert.equal(install?.cwd, path.join(h.cwd, 'qodalis-console-a'));
        await h.exec(['init', 'b', '--kind', 'server']);
        assert.ok(h.spawned.some((s) => s.args[0] === 'install' && s.cwd === path.join(h.cwd, 'qodalis-server-plugin-b')));
    });
});

test('init --kind: flag validation', async () => {
    await withHarness({}, async (h) => {
        for (const argv of [
            ['init', 'x', '--kind', 'console', '--platform', 'node'],
            ['init', 'x', '--kind', 'server', '--platform', 'java'],
            ['init', 'x', '--kind', 'console', '--processor-name', 'X'],
            ['init', 'x', '--kind', 'server', '--scope', 'qodalis'],
            ['init', 'x', '--kind', 'console', '--package', '@qodalis/console-x'],
            ['init', 'x', '--kind', 'server', '--package', 'qodalis-cli-x'],
            ['init', 'Bad Name', '--kind', 'console'],
            ['init', 'x', '--kind', 'server', '--icon', 'two words'],
            ['init', 'x', '--kind', 'server', '--title', 'a\nb'],
            ['init', 'x', '--platform', 'python'],
            ['init', 'x', '--title', 'T'],
        ]) {
            const r = await h.exec([...argv, '--no-install']);
            assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
            assert.match(r.err, /EUSAGE/);
        }
        assert.deepEqual(fs.readdirSync(h.cwd), [], 'nothing is written on a usage error');
    });
});

test('init refuses an existing console or server folder (EEXIST)', async () => {
    await withHarness({}, async (h) => {
        fs.mkdirSync(path.join(h.cwd, 'qodalis-console-x'));
        const r = await h.exec(['init', 'x', '--kind', 'console', '--no-install']);
        assert.equal(r.code, 1);
        assert.match(r.err, /EEXIST/);
    });
});

test('interactive init asks the kind first, then the kind\'s questions', async () => {
    const asked: string[] = [];
    await withHarness(
        {
            isTTY: true,
            stdinTTY: true,
            prompt: {
                select: async (o: { message: string; choices: { value: string; name?: string; description?: string }[] }) => {
                    asked.push(o.message);
                    if (o.message.startsWith('What do you want')) {
                        assert.deepEqual(o.choices.map((c) => c.value), ['web', 'console', 'server', 'site-theme']);
                        assert.ok(o.choices.every((c) => c.description && c.name), 'one line explaining each');
                        return 'server';
                    }
                    if (o.message.startsWith('What does the plugin do')) {
                        assert.deepEqual(o.choices.map((c) => c.value), ['command', 'cache-store']);
                        assert.ok(o.choices.every((c) => c.description && c.name), 'one line explaining each');
                        return 'command';
                    }
                    return 'node,python';
                },
                input: async (o) => {
                    asked.push(o.message);
                    if (o.message.startsWith('npm scope')) return 'acme';
                    if (o.message.startsWith('Plugin id')) return 'kanban';
                    return o.default ?? 'x';
                },
            } as never,
        },
        async (h) => {
            const r = await h.exec(['init', '--no-install']);
            assert.equal(r.code, 0, r.err + r.out);
            assert.match(asked[0], /^What do you want/);
            const dir = path.join(h.cwd, 'qodalis-server-plugin-kanban');
            const pkg = readJson(path.join(dir, 'package.json'));
            assert.equal(pkg.name, '@acme/server-plugin-kanban');
            assert.deepEqual(pkg.qodalis.platforms, { python: 'acme-qodalis-kanban' });
            assert.ok(fs.existsSync(path.join(dir, 'python')) && !fs.existsSync(path.join(dir, 'dotnet')));
        },
    );
});

test('non-interactive init without --kind is a web plugin and never asks', async () => {
    await withHarness({}, async (h) => {
        const r = await h.exec(['init', 'plain', '--no-install', '--json']);
        assert.equal(JSON.parse(r.out).package, 'plain-qodalis-plugin');
    });
});

test('names never collide with the reserved official ones', () => {
    for (const scope of [undefined, '@acme', '@cli', '@x_y']) {
        for (const name of ['kanban', 'a', 'cli', 'qodalis', 'cli-x']) {
            const names = [deriveConsolePackageName('qd', name, scope), deriveServerPackageName('qd', name, scope), derivePythonPackageName('qd', name, scope)];
            for (const n of names) assert.equal(isReservedPackageName(n), false, n);
            if (!(name === 'qodalis' && !scope)) assert.ok(!/^qodalis\./i.test(deriveDotnetPackageName('qd', name, scope)));
            assert.match(pythonModuleName(derivePythonPackageName('qd', name, scope)), /^[a-z][a-z0-9_]*$/);
        }
    }
    assert.equal(deriveDotnetPackageName('qd', 'kanban-board', '@acme'), 'Acme.Qodalis.KanbanBoard');
    assert.equal(deriveDotnetPackageName('qd', 'kanban', undefined), 'Kanban.Qodalis');
    assert.deepEqual(parsePlatforms('qd', ['dotnet,python']), ['node', 'python', 'dotnet']);
    assert.deepEqual(parsePlatforms('qd', undefined), ['node']);
});

test('a Node-only server plugin does not need valid Python or NuGet names (scopes valid on npm only)', async () => {
    await withHarness({}, async (h) => {
        for (const scope of ['1acme', 'a~b']) {
            const r = await h.exec(['init', 'x' + scope.replace(/\W/g, ''), '--kind', 'server', '--scope', scope, '--no-install', '--json']);
            assert.equal(r.code, 0, `${scope}: ${r.err}`);
        }
        const py = await h.exec(['init', 'p', '--kind', 'server', '--scope', 'a~b', '--platform', 'python', '--no-install']);
        assert.equal(py.code, 2);
        assert.match(py.err, /PyPI/);
        assert.match(py.err, /--scope/);
    });
});

test('NuGet ids may start with a digit; reserved or foreign prefixes are refused with a hint', () => {
    assert.equal(deriveDotnetPackageName('qd', 'kanban', '@1acme'), '1acme.Qodalis.Kanban');
    for (const scope of ['@qodalis-', '@system', '@microsoft']) {
        assert.throws(() => deriveDotnetPackageName('qd', 'x', scope), (e: Error) => /--scope/.test((e as { hint?: string }).hint ?? ''), scope);
    }
    assert.throws(() => deriveDotnetPackageName('qd', 'qodalis', undefined), /Qodalis\./, 'Qodalis.Qodalis');
});

test('PyPI names are checked after PEP 503 normalisation', async () => {
    assert.throws(() => derivePythonPackageName('qd', 'x', '@qodalis.cli'), /reserves qodalis-server/);
    assert.throws(() => derivePythonPackageName('qd', 'x', '@qodalis_server'), /reserves qodalis-server/);
    await withHarness({}, async (h) => {
        const r = await h.exec(['init', 'x', '--kind', 'server', '--package', '@qodalis.cli/x', '--platform', 'python', '--no-install']);
        assert.equal(r.code, 2);
        assert.match(r.err, /EUSAGE/);
        assert.deepEqual(fs.readdirSync(h.cwd), []);
    });
});

test('a failed install of a console or server project is a warning and exit 0, with the install step listed', async () => {
    await withHarness({}, async (h) => {
        const failing = { spawn: async (_c: string, args: string[]) => ({ code: args[0] === 'install' ? 1 : 0, stdout: '', stderr: '' }) };
        for (const kind of ['console', 'server']) {
            const r = await h.exec(['init', 'f' + kind, '--kind', kind, '--json'], failing);
            assert.equal(r.code, 0, kind);
            assert.equal(JSON.parse(r.out).installed, false);
            const human = await h.exec(['init', 'g' + kind, '--kind', kind], failing);
            assert.equal(human.code, 0, kind);
            assert.match(human.err, /warn.*pnpm install failed|warn.*npm install failed/);
            assert.match(human.out, /\d\. (npm|pnpm) install/);
        }
    });
});
