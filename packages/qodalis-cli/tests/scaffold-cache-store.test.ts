import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { transformSync } from 'esbuild';
import { withHarness } from './helpers';
import { scaffoldServerPlugin } from '../src/scaffold/server';
import { parseTemplate } from '../src/scaffold/names';
import { checkPackageDir, errorsOf } from '../src/publish/manifest';
import type { ServerAnswers } from '../src/scaffold/names';

const answers = (over: Partial<ServerAnswers> = {}): ServerAnswers => ({
    name: 'kanban-board',
    description: 'Boards for teams',
    title: 'Kanban board',
    icon: '📋',
    platforms: ['node'],
    packageName: '@acme/server-plugin-kanban-board',
    pythonPackage: 'acme-qodalis-kanban-board',
    pythonModule: 'acme_qodalis_kanban_board',
    dotnetPackage: 'Acme.Qodalis.KanbanBoard',
    ...over,
});

const cache = (over: Partial<ServerAnswers> = {}): ServerAnswers => answers({ template: 'cache-store', name: 'my-cache', title: 'My cache', icon: '🗄️', packageName: '@acme/server-plugin-my-cache', pythonPackage: 'acme-qodalis-my-cache', pythonModule: 'acme_qodalis_my_cache', dotnetPackage: 'Acme.Qodalis.MyCache', ...over });

function withDir<T>(fn: (cwd: string) => T): T {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-cache-store-'));
    try {
        return fn(cwd);
    } finally {
        fs.rmSync(cwd, { recursive: true, force: true });
    }
}

const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), 'utf-8');
const sha = (dir: string, file: string) => createHash('sha256').update(fs.readFileSync(path.join(dir, file))).digest('hex');

const NODE_FILES = ['package.json', 'tsconfig.json', 'pnpm-workspace.yaml', '.gitignore', 'src/my-cache-store.ts', 'src/plugin.ts', 'src/index.ts', 'tests/my-cache-store.test.ts', 'README.md', 'AGENTS.md'];
const PYTHON_FILES = ['python/pyproject.toml', 'python/.gitignore', 'python/acme_qodalis_my_cache/__init__.py', 'python/acme_qodalis_my_cache/store.py', 'python/acme_qodalis_my_cache/plugin.py', 'python/tests/test_acme_qodalis_my_cache.py', 'python/README.md'];
const DOTNET_FILES = ['dotnet/Acme.Qodalis.MyCache.csproj', 'dotnet/.gitignore', 'dotnet/MyCachePluginEntry.cs', 'dotnet/MyCacheStore.cs', 'dotnet/tests/Acme.Qodalis.MyCache.Tests.csproj', 'dotnet/tests/MyCacheStoreTests.cs', 'dotnet/README.md'];

const hasPython = spawnSync('python3', ['-I', '-c', 'import ast'], { encoding: 'utf-8' }).status === 0;

// --- the default template is what it was ---

test('the command template is unchanged: every generated file has the hash it had before --template existed', () => {
    const golden = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/server-command-template.sha256.json'), 'utf-8')) as Record<string, string>;
    for (const template of [undefined, 'command'] as const) {
        withDir((cwd) => {
            const r = scaffoldServerPlugin(answers({ platforms: ['node', 'python', 'dotnet'], ...(template ? { template } : {}) }), cwd);
            assert.deepEqual([...r.files].sort(), Object.keys(golden).sort());
            for (const file of r.files) assert.equal(sha(r.dir, file), golden[file], `${file} (template ${template ?? 'default'}) changed`);
        });
    }
});

// --- generated files ---

test('cache-store file lists: node only, node + python, all three; the node package is at the root', () => {
    withDir((cwd) => {
        const r = scaffoldServerPlugin(cache(), cwd);
        assert.equal(r.dir, path.join(cwd, 'qodalis-server-plugin-my-cache'));
        assert.deepEqual([...r.files].sort(), [...NODE_FILES].sort());
        for (const f of r.files) assert.ok(fs.existsSync(path.join(r.dir, f)), f);
        assert.ok(!fs.existsSync(path.join(r.dir, 'python')) && !fs.existsSync(path.join(r.dir, 'dotnet')));
    });
    withDir((cwd) => assert.deepEqual([...scaffoldServerPlugin(cache({ platforms: ['node', 'python'] }), cwd).files].sort(), [...NODE_FILES, ...PYTHON_FILES].sort()));
    withDir((cwd) => assert.deepEqual([...scaffoldServerPlugin(cache({ platforms: ['node', 'dotnet'] }), cwd).files].sort(), [...NODE_FILES, ...DOTNET_FILES].sort()));
    withDir((cwd) => {
        const r = scaffoldServerPlugin(cache({ platforms: ['node', 'python', 'dotnet'] }), cwd);
        assert.deepEqual([...r.files].sort(), [...NODE_FILES, ...PYTHON_FILES, ...DOTNET_FILES].sort());
        assert.ok(r.files.every((f) => !f.includes('\\')));
    });
});

test('the cache-store package.json: the qodalis block of cache-redis, the abstractions range of the command template, python/ and dotnet/ never published', () => {
    withDir((cwd) => {
        const r = scaffoldServerPlugin(cache({ platforms: ['node', 'python', 'dotnet'] }), cwd);
        const pkg = JSON.parse(read(r.dir, 'package.json'));
        assert.deepEqual(Object.keys(pkg.qodalis), ['kind', 'plugin', 'title', 'icon', 'platforms', 'entry', 'order', 'config']);
        assert.deepEqual({ ...pkg.qodalis, config: undefined }, {
            kind: 'server',
            plugin: 'my-cache',
            title: 'My cache',
            icon: '🗄️',
            platforms: { python: 'acme-qodalis-my-cache', dotnet: 'Acme.Qodalis.MyCache' },
            entry: './dist/plugin.js',
            order: 40,
            config: undefined,
        });
        assert.deepEqual(
            pkg.qodalis.config.entries.map((e: { key: string; type: string }) => [e.key, e.type]),
            [['connectionString', 'secret'], ['keyPrefix', 'string']],
        );
        assert.equal(pkg.qodalis.config.entries[0].sensitive, true);
        assert.ok(pkg.keywords.includes('qodalis-server-plugin') && pkg.keywords.includes('cache-store'));
        assert.deepEqual(pkg.files, ['dist', 'README.md']);
        const command = JSON.parse(read(scaffoldServerPlugin(answers({ name: 'other', packageName: '@acme/server-plugin-other' }), cwd).dir, 'package.json'));
        assert.equal(pkg.peerDependencies['@qodalis/cli-server-abstractions'], command.peerDependencies['@qodalis/cli-server-abstractions']);
        assert.equal(pkg.devDependencies['@qodalis/cli-server-abstractions'], command.devDependencies['@qodalis/cli-server-abstractions']);
        assert.match(read(r.dir, 'python/pyproject.toml'), /"qodalis-cli-server-abstractions>=1\.0\.0b\d+"/);
        assert.match(read(r.dir, 'dotnet/Acme.Qodalis.MyCache.csproj'), /<PackageReference Include="Qodalis\.Cli" Version="1\.0\.0-beta\.\d+" \/>/);
    });
});

test('the cache-store manifest passes the publish checks once the entry exists', () => {
    withDir((cwd) => {
        const r = scaffoldServerPlugin(cache({ platforms: ['node', 'python', 'dotnet'] }), cwd);
        fs.mkdirSync(path.join(r.dir, 'dist'));
        fs.writeFileSync(path.join(r.dir, 'dist', 'plugin.js'), 'exports.createPlugin = async () => ({});\n');
        const report = checkPackageDir(JSON.parse(read(r.dir, 'package.json')), r.dir);
        assert.deepEqual(errorsOf(report), []);
        assert.equal(report.kind, 'server');
    });
});

test('cache-store: the store has every contract member, the places for the backend are marked, and the shared flag is explained', () => {
    withDir((cwd) => {
        const r = scaffoldServerPlugin(cache({ platforms: ['node', 'python', 'dotnet'] }), cwd);
        const node = read(r.dir, 'src/my-cache-store.ts');
        for (const member of ['readonly name', 'readonly shared = false', 'readonly lists', 'evictionListener', 'describe()', 'start(', 'stop()', 'ping()', 'get(key', 'set(key', 'delete(key', 'deleteByTag(', 'deleteByPrefix(', 'keys(prefix', 'stats()']) assert.ok(node.includes(member), `node store: ${member}`);
        assert.ok((node.match(/BACKEND:/g) ?? []).length >= 10, 'node: BACKEND markers');
        assert.match(node, /SHARED: do other copies of the server see the same entries/);
        assert.match(node, /cache:invalidated/);
        const py = read(r.dir, 'python/acme_qodalis_my_cache/store.py');
        for (const member of ['name = ', 'shared = False', 'lists = True', 'eviction_listener', 'def describe', 'async def start', 'async def stop', 'async def ping', 'async def get', 'async def set', 'async def delete(', 'async def delete_by_tag', 'async def delete_by_prefix', 'async def keys', 'async def stats']) assert.ok(py.includes(member), `python store: ${member}`);
        assert.ok((py.match(/BACKEND:/g) ?? []).length >= 10, 'python: BACKEND markers');
        assert.match(py, /SHARED: do other copies of the server see the same entries/);
        const cs = read(r.dir, 'dotnet/MyCacheStore.cs');
        for (const member of ['public string Name', 'public bool Shared => false', 'public bool Lists', 'EvictionListener', 'Describe()', 'StartAsync', 'StopAsync', 'PingAsync', 'GetAsync', 'SetAsync', 'DeleteAsync', 'DeleteByTagAsync', 'DeleteByPrefixAsync', 'KeysAsync', 'StatsAsync']) assert.ok(cs.includes(member), `dotnet store: ${member}`);
        assert.ok((cs.match(/BACKEND:/g) ?? []).length >= 10, 'dotnet: BACKEND markers');
        assert.match(cs, /SHARED: do other copies of the server see the same entries/);
    });
});

test('cache-store: the entry hands the store to the server with the settings, the order and the key prefix', () => {
    withDir((cwd) => {
        const r = scaffoldServerPlugin(cache({ platforms: ['node', 'python', 'dotnet'] }), cwd);
        const node = read(r.dir, 'src/plugin.ts');
        for (const text of ['cacheStore: store', 'export const order = 40', "key: 'connectionString'", "key: 'keyPrefix'", 'QCLI_CACHE_MY_CACHE_CONNECTION_STRING', 'context.deploymentId', 'needsConfiguration']) assert.ok(node.includes(text), `node entry: ${text}`);
        const py = read(r.dir, 'python/acme_qodalis_my_cache/plugin.py');
        for (const text of ['self.cache_store = store', 'order = 40', 'key="connectionString"', 'key="keyPrefix"', 'QCLI_CACHE_MY_CACHE_CONNECTION_STRING', 'deployment_id', 'needs_configuration']) assert.ok(py.includes(text), `python entry: ${text}`);
        const cs = read(r.dir, 'dotnet/MyCachePluginEntry.cs');
        for (const text of ['AddCliCacheStore', '[assembly: CliPlugin(typeof(Acme.Qodalis.MyCache.MyCachePluginEntry), Id = "my-cache")]', 'Key = "connectionString"', 'Key = "keyPrefix"', 'QCLI_CACHE_MY_CACHE_CONNECTION_STRING', 'ResolveDeploymentId', 'NeedsConfiguration']) assert.ok(cs.includes(text), `dotnet entry: ${text}`);
    });
});

test('cache-store READMEs say how to mount the plugin, the settings, QCLI_CACHE_BACKEND, health and the contract', () => {
    withDir((cwd) => {
        const r = scaffoldServerPlugin(cache({ platforms: ['node', 'python', 'dotnet'] }), cwd);
        const root = read(r.dir, 'README.md');
        for (const text of ['builder.addPlugin(', 'builder.setCacheStore(', 'admin plugins install my-cache', 'config set my-cache.settings.connectionString', 'QCLI_CACHE_MY_CACHE_CONNECTION_STRING', 'QCLI_CACHE_BACKEND', 'QCLI_DEPLOYMENT_ID', 'BACKEND:', 'Shared or not', 'cache:invalidated', 'ping', 'qd publish', 'https://console.qodalis.com/docs/cache/stores', 'qodalis.platforms']) assert.ok(root.includes(text), `root README: ${text}`);
        assert.ok(read(r.dir, 'python/README.md').includes('builder.add_plugin('));
        assert.ok(read(r.dir, 'python/README.md').includes('pytest'));
        assert.ok(read(r.dir, 'dotnet/README.md').includes('AddPlugin<Acme.Qodalis.MyCache.MyCachePluginEntry>'));
        assert.ok(read(r.dir, 'dotnet/README.md').includes('AddCliCacheStore'));
        assert.match(read(r.dir, 'AGENTS.md'), /cache store/);
    });
});

test('cache-store: TypeScript transpiles, Python compiles, the C# is balanced, the csproj is well-formed', () => {
    withDir((cwd) => {
        const r = scaffoldServerPlugin(cache({ platforms: ['node', 'python', 'dotnet'] }), cwd);
        for (const f of r.files.filter((x) => x.endsWith('.json'))) JSON.parse(read(r.dir, f));
        for (const f of r.files.filter((x) => x.endsWith('.ts'))) assert.ok(transformSync(read(r.dir, f), { loader: 'ts', format: 'cjs', logLevel: 'silent' }).code.length > 0, f);
        if (hasPython) {
            for (const f of r.files.filter((x) => x.endsWith('.py'))) {
                const check = spawnSync('python3', ['-I', '-c', 'import ast, sys; ast.parse(open(sys.argv[1], encoding="utf-8").read(), sys.argv[1])', path.join(r.dir, f)], { encoding: 'utf-8' });
                assert.equal(check.status, 0, `${f}: ${check.stderr}`);
            }
        }
        for (const f of r.files.filter((x) => x.endsWith('.cs'))) {
            const code = read(r.dir, f).replace(/"(?:[^"\\\n]|\\.)*"/g, '""').replace(/\/\/[^\n]*/g, '');
            assert.equal([...code].reduce((n, ch) => n + (ch === '{' ? 1 : ch === '}' ? -1 : 0), 0), 0, `${f}: braces`);
            assert.equal([...code].reduce((n, ch) => n + (ch === '(' ? 1 : ch === ')' ? -1 : 0), 0), 0, `${f}: parentheses`);
        }
        for (const f of r.files.filter((x) => x.endsWith('.csproj'))) {
            const body = read(r.dir, f).replace(/<!--[\s\S]*?-->/g, '');
            assert.ok(!/&(?!(?:amp|lt|gt|quot|apos|#\d+);)/.test(body), `${f}: raw ampersand`);
            assert.equal((body.match(/<(?!\/|\?)[A-Za-z][^>]*[^/]>/g) ?? []).length, (body.match(/<\/[A-Za-z][^>]*>/g) ?? []).length, `${f}: tags`);
        }
    });
});

test('cache-store: a hostile title and description break no file', () => {
    const hostile = 'He said "hi" and \'bye\' \\ ${x} """ </script><!-- & <b> \u2028 line1\nline2 {{ }} %s #hash [t] \u0001 end';
    withDir((cwd) => {
        const r = scaffoldServerPlugin(cache({ description: hostile, title: hostile, icon: '"\'<\\>', platforms: ['node', 'python', 'dotnet'] }), cwd);
        for (const f of r.files) assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f\u0085\u2028\u2029]/.test(read(r.dir, f)), `${f}: control character`);
        JSON.parse(read(r.dir, 'package.json'));
        for (const f of r.files.filter((x) => x.endsWith('.ts'))) transformSync(read(r.dir, f), { loader: 'ts', format: 'cjs', logLevel: 'silent' });
        if (hasPython) {
            for (const f of r.files.filter((x) => x.endsWith('.py'))) {
                const check = spawnSync('python3', ['-I', '-c', 'import ast, sys; ast.parse(open(sys.argv[1], encoding="utf-8").read(), sys.argv[1])', path.join(r.dir, f)], { encoding: 'utf-8' });
                assert.equal(check.status, 0, `${f}: ${check.stderr}`);
            }
        }
        for (const f of r.files.filter((x) => x.endsWith('.csproj'))) assert.ok(!/&(?!(?:amp|lt|gt|quot|apos|#\d+);)/.test(read(r.dir, f)), f);
    });
});

// --- the option ---

test('parseTemplate: command and cache-store; anything else is a usage error that lists them', () => {
    assert.equal(parseTemplate('qd', undefined), 'command');
    assert.equal(parseTemplate('qd', 'cache-store'), 'cache-store');
    assert.equal(parseTemplate('qd', ' Cache-Store '), 'cache-store');
    assert.throws(() => parseTemplate('qd', 'redis'), /unknown template "redis": use command or cache-store/);
});

test('init --kind server --template cache-store: scaffolds the template with its own defaults and says so in the JSON', async () => {
    await withHarness({}, async (h) => {
        const r = await h.exec(['init', 'my-cache', '--kind', 'server', '--template', 'cache-store', '--scope', 'acme', '--platform', 'node,python,dotnet', '--no-install', '--json']);
        assert.equal(r.code, 0, r.err);
        const doc = JSON.parse(r.out);
        assert.equal(doc.template, 'cache-store');
        assert.equal(doc.icon, '🗄️');
        assert.deepEqual([...doc.files].sort(), [...NODE_FILES, ...PYTHON_FILES, ...DOTNET_FILES].sort());
        const pkg = JSON.parse(fs.readFileSync(path.join(doc.dir, 'package.json'), 'utf-8'));
        assert.equal(pkg.description, 'Cache store for my-cache');
        assert.equal(pkg.qodalis.order, 40);
        const human = await h.exec(['init', 'other-cache', '--kind', 'server', '--template', 'cache-store', '--scope', 'acme', '--no-install']);
        assert.equal(human.code, 0, human.err);
        assert.match(human.err + human.out, /from the cache-store template/);
        assert.match(human.out, /where the code says BACKEND: in src\/other-cache-store\.ts/);
    });
});

test('init --kind server without --template, and with --template command, make the same project (the default is command)', async () => {
    await withHarness({}, async (h) => {
        const a = JSON.parse((await h.exec(['init', 'one', '--kind', 'server', '--scope', 'acme', '--platform', 'node,python,dotnet', '--no-install', '--json'])).out);
        const b = JSON.parse((await h.exec(['init', 'two', '--kind', 'server', '--template', 'command', '--scope', 'acme', '--platform', 'node,python,dotnet', '--no-install', '--json'])).out);
        assert.equal(a.template, 'command');
        assert.equal(b.template, 'command');
        assert.equal(a.files.length, b.files.length);
        assert.ok(a.files.includes('src/one-processor.ts') && b.files.includes('src/two-processor.ts'));
        assert.equal(JSON.parse(fs.readFileSync(path.join(a.dir, 'package.json'), 'utf-8')).description, 'Server plugin for one');
    });
});

test('--template: an unknown value, and any kind but server, are usage errors that write nothing', async () => {
    await withHarness({}, async (h) => {
        for (const argv of [
            ['init', 'x', '--kind', 'server', '--template', 'redis'],
            ['init', 'x', '--kind', 'server', '--template', ''],
            ['init', 'x', '--kind', 'console', '--template', 'cache-store'],
            ['init', 'x', '--kind', 'web', '--template', 'cache-store'],
            ['init', 'x', '--template', 'cache-store'],
        ]) {
            const r = await h.exec([...argv, '--no-install']);
            assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
            assert.match(r.err, /EUSAGE/);
        }
        const bad = await h.exec(['init', 'x', '--kind', 'server', '--template', 'redis', '--no-install']);
        assert.match(bad.err, /--template must be one of: command, cache-store/);
        const wrongKind = await h.exec(['init', 'x', '--kind', 'console', '--template', 'cache-store', '--no-install']);
        assert.match(wrongKind.err, /--template is only valid for server plugins \(--kind server\)/);
        const web = await h.exec(['init', 'x', '--template', 'cache-store', '--no-install']);
        assert.match(web.err, /--template is only valid with --kind server/);
        assert.deepEqual(fs.readdirSync(h.cwd), [], 'nothing is written on a usage error');
    });
});

test('interactive init of a server plugin asks the template before the name, and the answer sets the defaults', async () => {
    const asked: string[] = [];
    await withHarness(
        {
            isTTY: true,
            stdinTTY: true,
            prompt: {
                select: async (o: { message: string; choices: { value: string; name?: string; description?: string }[] }) => {
                    asked.push(o.message);
                    if (o.message.startsWith('What do you want')) return 'server';
                    if (o.message.startsWith('What does the plugin do')) {
                        assert.deepEqual(o.choices.map((c) => c.value), ['command', 'cache-store']);
                        return 'cache-store';
                    }
                    return 'node';
                },
                input: async (o: { message: string; default?: string }) => {
                    asked.push(o.message);
                    if (o.message.startsWith('npm scope')) return 'acme';
                    if (o.message.startsWith('Plugin id')) return 'kv';
                    if (o.message.startsWith('Description')) assert.equal(o.default, 'Cache store for kv');
                    if (o.message.startsWith('Icon')) assert.equal(o.default, '🗄️');
                    return o.default ?? 'x';
                },
            } as never,
        },
        async (h) => {
            const r = await h.exec(['init', '--no-install']);
            assert.equal(r.code, 0, r.err + r.out);
            assert.ok(asked.findIndex((m) => m.startsWith('What does the plugin do')) < asked.findIndex((m) => m.startsWith('Plugin id')), 'the template is asked before the name');
            assert.ok(fs.existsSync(path.join(h.cwd, 'qodalis-server-plugin-kv', 'src', 'kv-store.ts')));
        },
    );
    // a console page and a server plugin with --template given never ask for it
    const askedAgain: string[] = [];
    await withHarness(
        {
            isTTY: true,
            stdinTTY: true,
            prompt: {
                select: async (o: { message: string }) => {
                    askedAgain.push(o.message);
                    return 'node';
                },
                input: async (o: { message: string; default?: string }) => {
                    if (o.message.startsWith('npm scope')) return 'acme';
                    if (o.message.startsWith('Plugin id')) return 'kv';
                    return o.default ?? 'x';
                },
            } as never,
        },
        async (h) => {
            const r = await h.exec(['init', '--kind', 'server', '--template', 'cache-store', '--no-install']);
            assert.equal(r.code, 0, r.err + r.out);
            assert.ok(!askedAgain.some((m) => m.startsWith('What does the plugin do')));
            const c = await h.exec(['init', '--kind', 'console', '--no-install']);
            assert.equal(c.code, 0, c.err + c.out);
            assert.ok(!askedAgain.some((m) => m.startsWith('What does the plugin do')));
        },
    );
});

test('the help text of init documents --template', async () => {
    await withHarness({}, async (h) => {
        const r = await h.exec(['help', 'init']);
        assert.equal(r.code, 0, r.err);
        assert.match(r.out, /--template/);
        assert.match(r.out, /cache-store/);
    });
});
