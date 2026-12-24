import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { transformSync } from 'esbuild';
import { scaffoldServerPlugin } from '../src/scaffold/server';
import { oneLine } from '../src/scaffold/server/escape';
import { safePythonModule, csNamespace } from '../src/scaffold/server/vars';
import { checkPackageDir, errorsOf } from '../src/publish/manifest';
import { QdError } from '../src/errors';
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

function withDir<T>(fn: (cwd: string) => T): T {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-server-scaffold-'));
    try {
        return fn(cwd);
    } finally {
        fs.rmSync(cwd, { recursive: true, force: true });
    }
}

const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), 'utf-8');

const NODE_FILES = ['package.json', 'tsconfig.json', 'pnpm-workspace.yaml', '.gitignore', 'src/kanban-board-processor.ts', 'src/kanban-board-module.ts', 'src/plugin.ts', 'src/index.ts', 'tests/kanban-board.test.ts', 'README.md', 'AGENTS.md'];
const PYTHON_FILES = ['python/pyproject.toml', 'python/.gitignore', 'python/acme_qodalis_kanban_board/__init__.py', 'python/acme_qodalis_kanban_board/module.py', 'python/acme_qodalis_kanban_board/plugin.py', 'python/tests/test_acme_qodalis_kanban_board.py', 'python/README.md'];
const DOTNET_FILES = ['dotnet/Acme.Qodalis.KanbanBoard.csproj', 'dotnet/.gitignore', 'dotnet/KanbanBoardPluginEntry.cs', 'dotnet/KanbanBoardModule.cs', 'dotnet/CliKanbanBoardCommandProcessor.cs', 'dotnet/tests/Acme.Qodalis.KanbanBoard.Tests.csproj', 'dotnet/tests/KanbanBoardTests.cs', 'dotnet/README.md'];

const HOSTILE = 'He said "hi" and \'bye\' \\ ${x} """ \'\'\' </script><!-- & <b> \u2028 \u2029 \u0085 line1\nline2\r\nline3\t{{ }} %s #hash [t] \u0001 end';

// --- small format checkers ---

/** `key = "string"` lines of a TOML file (basic strings only: what the template writes), decoded; throws on a bad line. */
function tomlStrings(text: string): Record<string, string> {
    const result: Record<string, string> = {};
    let inArray = false;
    for (const raw of text.split('\n')) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        if (inArray) {
            if (line === ']') inArray = false;
            else assert.match(line, /^"(?:[^"\\\u0000-\u001f]|\\(?:[\\"]|u[0-9a-f]{4}))*",?$/, `array item: ${line}`);
            continue;
        }
        if (/^\[[A-Za-z0-9_.-]+(\."[^"]+")?\]$/.test(line) || /^\[[^\]]+\]$/.test(line)) continue;
        const m = /^([A-Za-z0-9_.-]+|"[^"]+")\s*=\s*(.+)$/.exec(line);
        assert.ok(m, `not a TOML line: ${line}`);
        const value = m[2];
        if (value === '[') {
            inArray = true;
            continue;
        }
        if (value.startsWith('[')) {
            assert.match(value, /^\[(?:"(?:[^"\\]|\\.)*"(?:, )?)*\]$/, `inline array: ${value}`);
            continue;
        }
        if (value.startsWith('"')) {
            assert.match(value, /^"(?:[^"\\\u0000-\u001f]|\\(?:[\\"]|u[0-9a-f]{4}))*"$/, `string: ${value}`);
            result[m[1]] = JSON.parse(value);
            continue;
        }
        assert.fail(`unexpected TOML value: ${line}`);
    }
    assert.ok(!inArray, 'unterminated array');
    return result;
}

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeXml = (text: string) => text.replace(/&(amp|lt|gt|quot|apos);/g, (_m, e: string) => XML_ENTITIES[e]);

/** Well-formed enough for the csproj templates: balanced tags, quoted attributes, no raw `&` or `<` in text. */
function assertWellFormedXml(xml: string, label: string): void {
    const body = xml.replace(/<!--[\s\S]*?-->/g, '');
    assert.ok(!/<!--|-->/.test(body), `${label}: stray comment marker`);
    assert.ok(!/&(?!(?:amp|lt|gt|quot|apos|#\d+);)/.test(body), `${label}: raw ampersand`);
    const stack: string[] = [];
    let rest = body;
    const tag = /<(\/?)([A-Za-z][\w.]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/;
    for (;;) {
        const i = rest.indexOf('<');
        if (i < 0) break;
        const m = tag.exec(rest.slice(i));
        assert.ok(m && m.index === 0, `${label}: bad tag near ${rest.slice(i, i + 60)}`);
        const [whole, closing, name, , selfClosing] = m;
        if (closing) assert.equal(stack.pop(), name, `${label}: </${name}> does not match`);
        else if (!selfClosing) stack.push(name);
        rest = rest.slice(0, i) + rest.slice(i + whole.length);
    }
    assert.deepEqual(stack, [], `${label}: unclosed tags`);
    assert.ok(!/[<>]/.test(rest.replace(/<\?xml[^>]*\?>/, '')), `${label}: stray angle bracket in text`);
}

/** Removes string literals, comments and char literals from C#, then returns the braces' balance by depth. */
function stripCs(code: string): string {
    return code.replace(/\/\/[^\n]*/g, '').replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
}

function assertBalancedCs(code: string, label: string): void {
    let depth = 0;
    for (const ch of stripCs(code)) {
        if (ch === '{') depth++;
        if (ch === '}') depth--;
        assert.ok(depth >= 0, `${label}: unmatched }`);
    }
    assert.equal(depth, 0, `${label}: unbalanced braces`);
    const parens = stripCs(code).split('').reduce((n, ch) => n + (ch === '(' ? 1 : ch === ')' ? -1 : 0), 0);
    assert.equal(parens, 0, `${label}: unbalanced parentheses`);
}

const csLiterals = (code: string): string[] =>
    [...code.replace(/\/\/[^\n]*/g, '').matchAll(/"((?:[^"\\\n]|\\.)*)"/g)].map((m) => m[1].replace(/\\u([0-9a-fA-F]{4})/g, (_x, h: string) => String.fromCharCode(parseInt(h, 16))).replace(/\\(["\\])/g, '$1'));

const hasPython = spawnSync('python3', ['-I', '-c', 'import ast'], { encoding: 'utf-8' }).status === 0;

const PY_CHECK = `
import ast, sys
path, needle = sys.argv[1], sys.argv[2]
tree = ast.parse(open(path, encoding='utf-8').read(), path)
if needle and not any(isinstance(n, ast.Constant) and n.value == needle for n in ast.walk(tree)):
    sys.exit('string not found: ' + needle)
`;

function pythonCheck(file: string, needle = ''): void {
    const r = spawnSync('python3', ['-I', '-c', PY_CHECK, file, needle], { encoding: 'utf-8' });
    assert.equal(r.status, 0, `${file}: ${r.stderr}`);
}

function eachFile(dir: string, files: string[], ext: string): string[] {
    return files.filter((f) => f.endsWith(ext)).map((f) => path.join(dir, f));
}

// --- tests ---

test('file lists: node only, node + python, all three; the node package is at the root', () => {
    withDir((cwd) => {
        const r = scaffoldServerPlugin(answers(), cwd);
        assert.equal(r.dir, path.join(cwd, 'qodalis-server-plugin-kanban-board'));
        assert.deepEqual([...r.files].sort(), [...NODE_FILES].sort());
        assert.deepEqual(r.updated, []);
        for (const f of r.files) assert.ok(fs.existsSync(path.join(r.dir, f)), f);
        assert.ok(!fs.existsSync(path.join(r.dir, 'python')) && !fs.existsSync(path.join(r.dir, 'dotnet')));
    });
    withDir((cwd) => {
        const r = scaffoldServerPlugin(answers({ platforms: ['node', 'python'] }), cwd);
        assert.deepEqual([...r.files].sort(), [...NODE_FILES, ...PYTHON_FILES].sort());
    });
    withDir((cwd) => {
        const r = scaffoldServerPlugin(answers({ platforms: ['node', 'dotnet'] }), cwd);
        assert.deepEqual([...r.files].sort(), [...NODE_FILES, ...DOTNET_FILES].sort());
    });
    withDir((cwd) => {
        const r = scaffoldServerPlugin(answers({ platforms: ['node', 'python', 'dotnet'] }), cwd);
        assert.deepEqual([...r.files].sort(), [...NODE_FILES, ...PYTHON_FILES, ...DOTNET_FILES].sort());
        assert.ok(r.files.every((f) => !f.includes('\\')));
    });
});

test('the node package.json: exact qodalis block, store keyword, files exclude python/ and dotnet/', () => {
    withDir((cwd) => {
        const r = scaffoldServerPlugin(answers({ platforms: ['node', 'python', 'dotnet'] }), cwd);
        const pkg = JSON.parse(read(r.dir, 'package.json'));
        assert.equal(pkg.name, '@acme/server-plugin-kanban-board');
        assert.ok(pkg.keywords.includes('qodalis-server-plugin'));
        assert.deepEqual(pkg.qodalis, {
            kind: 'server',
            plugin: 'kanban-board',
            title: 'Kanban board',
            icon: '📋',
            platforms: { python: 'acme-qodalis-kanban-board', dotnet: 'Acme.Qodalis.KanbanBoard' },
            entry: './dist/plugin.js',
            autoInstall: true,
        });
        assert.equal(pkg.qodalis.publisher, undefined, 'qd publish adds the publisher');
        assert.deepEqual(pkg.files, ['dist', 'README.md']);
        assert.ok(!JSON.stringify(pkg.files).match(/python|dotnet/));
        assert.match(pkg.peerDependencies['@qodalis/cli-server-abstractions'], /^\^1\.0\.0-beta\.\d+$/);
        assert.equal(pkg.scripts.build, 'tsc -p tsconfig.json');
        assert.match(pkg.scripts.prepublishOnly, /build/);
    });
});

test('platforms in the qodalis block only for the selected ones; omitted for node only', () => {
    withDir((cwd) => {
        const pkg = JSON.parse(read(scaffoldServerPlugin(answers(), cwd).dir, 'package.json'));
        assert.ok(!('platforms' in pkg.qodalis));
    });
    withDir((cwd) => {
        const pkg = JSON.parse(read(scaffoldServerPlugin(answers({ platforms: ['node', 'python'] }), cwd).dir, 'package.json'));
        assert.deepEqual(pkg.qodalis.platforms, { python: 'acme-qodalis-kanban-board' });
    });
    withDir((cwd) => {
        const pkg = JSON.parse(read(scaffoldServerPlugin(answers({ platforms: ['node', 'dotnet'] }), cwd).dir, 'package.json'));
        assert.deepEqual(pkg.qodalis.platforms, { dotnet: 'Acme.Qodalis.KanbanBoard' });
    });
});

test('the node manifest passes checkPackageDir once the entry exists', () => {
    withDir((cwd) => {
        const r = scaffoldServerPlugin(answers({ platforms: ['node', 'python', 'dotnet'] }), cwd);
        fs.mkdirSync(path.join(r.dir, 'dist'));
        fs.writeFileSync(path.join(r.dir, 'dist', 'plugin.js'), 'exports.createPlugin = async () => ({});\n');
        const report = checkPackageDir(JSON.parse(read(r.dir, 'package.json')), r.dir);
        assert.deepEqual(errorsOf(report), []);
        assert.equal(report.kind, 'server');
    });
});

test('every JSON file parses; TypeScript transpiles; entry and module are CommonJS-able', () => {
    withDir((cwd) => {
        const r = scaffoldServerPlugin(answers(), cwd);
        for (const f of r.files.filter((x) => x.endsWith('.json'))) JSON.parse(read(r.dir, f));
        for (const f of r.files.filter((x) => x.endsWith('.ts'))) {
            const out = transformSync(read(r.dir, f), { loader: 'ts', format: 'cjs', logLevel: 'silent' });
            assert.ok(out.code.length > 0, f);
        }
        const plugin = read(r.dir, 'src/plugin.ts');
        assert.match(plugin, /export async function createPlugin/);
        assert.match(plugin, /export const plugin/);
        assert.match(read(r.dir, 'src/kanban-board-processor.ts'), /class CliKanbanBoardCommandProcessor extends CliCommandProcessor/);
    });
});

test('python: pyproject parses, entry point and names, files compile', () => {
    withDir((cwd) => {
        const r = scaffoldServerPlugin(answers({ platforms: ['node', 'python'] }), cwd);
        const toml = read(r.dir, 'python/pyproject.toml');
        const strings = tomlStrings(toml);
        assert.equal(strings.name, 'acme-qodalis-kanban-board');
        assert.equal(strings.description, 'Boards for teams');
        assert.equal(strings['kanban-board'], 'acme_qodalis_kanban_board.plugin:create_plugin');
        assert.match(toml, /\[project\.entry-points\."qodalis_cli\.plugins"\]/);
        assert.match(toml, /"qodalis-cli-server-abstractions>=1\.0\.0b\d+"/);
        assert.match(toml, /asyncio_mode = "auto"/);
        if (hasPython) for (const f of eachFile(r.dir, r.files, '.py')) pythonCheck(f);
    });
});

test('dotnet: csproj well-formed, PackageReference not ProjectReference, namespace and braces', () => {
    withDir((cwd) => {
        const r = scaffoldServerPlugin(answers({ platforms: ['node', 'dotnet'] }), cwd);
        const csproj = read(r.dir, 'dotnet/Acme.Qodalis.KanbanBoard.csproj');
        assertWellFormedXml(csproj, 'csproj');
        assertWellFormedXml(read(r.dir, 'dotnet/tests/Acme.Qodalis.KanbanBoard.Tests.csproj'), 'tests csproj');
        assert.match(csproj, /<PackageId>Acme\.Qodalis\.KanbanBoard<\/PackageId>/);
        assert.match(csproj, /<TargetFramework>net10\.0<\/TargetFramework>/);
        assert.match(csproj, /<PackageReference Include="Qodalis\.Cli" Version="1\.0\.0-beta\.\d+" \/>/);
        assert.ok(!csproj.includes('ProjectReference'));
        assert.match(csproj, /<Compile Remove="tests\/\*\*" \/>/);
        for (const f of eachFile(r.dir, r.files, '.cs')) {
            const code = fs.readFileSync(f, 'utf-8');
            assertBalancedCs(code, f);
            const ns = /^namespace ([^;\s]+);/m.exec(code);
            assert.ok(ns, f);
            for (const part of ns[1].split('.')) assert.match(part, /^[A-Za-z_][A-Za-z0-9_]*$/, `${f}: namespace ${ns[1]}`);
        }
        const entry = read(r.dir, 'dotnet/KanbanBoardPluginEntry.cs');
        assert.match(entry, /\[assembly: CliPlugin\(typeof\(Acme\.Qodalis\.KanbanBoard\.KanbanBoardPluginEntry\), Id = "kanban-board"\)\]/);
    });
});

test('name collisions: a python module never starts with a digit; a C# namespace segment is an identifier', () => {
    assert.equal(safePythonModule('1acme_qodalis_x'), 'plugin_1acme_qodalis_x');
    assert.equal(safePythonModule('acme_qodalis_x'), 'acme_qodalis_x');
    assert.equal(safePythonModule('_x'), '_x');
    assert.equal(csNamespace('Acme.2Fast.Qodalis.X'), 'Acme._2Fast.Qodalis.X');
    assert.equal(csNamespace('1Acme.Qodalis.X'), '_1Acme.Qodalis.X');
    withDir((cwd) => {
        const r = scaffoldServerPlugin(answers({ name: 'x1', platforms: ['node', 'python', 'dotnet'], pythonPackage: '1acme-qodalis-x1', pythonModule: '1acme_qodalis_x1', dotnetPackage: '1Acme.Qodalis.X1' }), cwd);
        assert.ok(r.files.includes('python/plugin_1acme_qodalis_x1/module.py'));
        const toml = tomlStrings(read(r.dir, 'python/pyproject.toml'));
        assert.equal(toml['x1'], 'plugin_1acme_qodalis_x1.plugin:create_plugin');
        assert.match(read(r.dir, 'python/tests/test_plugin_1acme_qodalis_x1.py'), /^from plugin_1acme_qodalis_x1 import /m);
        assert.match(read(r.dir, 'dotnet/X1PluginEntry.cs'), /^namespace _1Acme\.Qodalis\.X1;/m);
        if (hasPython) for (const f of eachFile(r.dir, r.files, '.py')) pythonCheck(f);
    });
});

test('hostile description, title and icon break no file', () => {
    withDir((cwd) => {
        const r = scaffoldServerPlugin(answers({ description: HOSTILE, title: HOSTILE, icon: '"\'<\\>', platforms: ['node', 'python', 'dotnet'] }), cwd);
        const line = oneLine(HOSTILE);
        // no file carries a raw Unicode line break or control character other than \n and \t
        for (const f of r.files) assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f\u0085\u2028\u2029]/.test(read(r.dir, f)), `${f}: control character`);
        // node
        const pkg = JSON.parse(read(r.dir, 'package.json'));
        assert.equal(pkg.description, line);
        assert.equal(pkg.qodalis.title, line);
        assert.equal(pkg.qodalis.icon, '"\'<\\>');
        for (const f of r.files.filter((x) => x.endsWith('.ts'))) transformSync(read(r.dir, f), { loader: 'ts', format: 'cjs', logLevel: 'silent' });
        // the entry's strings come back exactly (evaluated with the module stubbed)
        const entry = transformSync(read(r.dir, 'src/plugin.ts'), { loader: 'ts', format: 'cjs' }).code;
        const loaded: { exports: { plugin?: { title: string; icon: string; id: string } } } = { exports: {} };
        new Function('module', 'exports', 'require', entry)(loaded, loaded.exports, () => ({ KanbanBoardModule: class {} }));
        const exported = loaded.exports;
        assert.equal(exported.plugin?.title, line);
        assert.equal(exported.plugin?.icon, '"\'<\\>');
        assert.equal(exported.plugin?.id, 'kanban-board');
        // python
        const toml = tomlStrings(read(r.dir, 'python/pyproject.toml'));
        assert.equal(toml.description, line);
        if (hasPython) {
            for (const f of eachFile(r.dir, r.files, '.py')) pythonCheck(f);
            pythonCheck(path.join(r.dir, 'python/acme_qodalis_kanban_board/module.py'), line);
            pythonCheck(path.join(r.dir, 'python/acme_qodalis_kanban_board/plugin.py'), line);
        }
        // dotnet
        const csproj = read(r.dir, 'dotnet/Acme.Qodalis.KanbanBoard.csproj');
        assertWellFormedXml(csproj, 'csproj');
        assert.equal(decodeXml(/<Description>(.*)<\/Description>/.exec(csproj)![1]), line);
        assert.equal(decodeXml(/<AssemblyMetadata Include="QodalisCliIcon" Value="([^"]*)"/.exec(csproj)![1]), '"\'<\\>');
        for (const f of eachFile(r.dir, r.files, '.cs')) assertBalancedCs(fs.readFileSync(f, 'utf-8'), f);
        assert.ok(csLiterals(read(r.dir, 'dotnet/CliKanbanBoardCommandProcessor.cs')).includes(line));
        assert.ok(csLiterals(read(r.dir, 'dotnet/KanbanBoardModule.cs')).includes(line));
        // markdown: the user text is escaped, never raw HTML
        for (const f of r.files.filter((x) => x.endsWith('.md'))) {
            const md = read(r.dir, f);
            for (const text of md.split('\n').filter((l) => l.includes('He said'))) assert.ok(!/(^|[^\\])[<>&|]/.test(text), `${f}: unescaped markup in ${text}`);
        }
    });
});

test('a description with only whitespace and an empty icon still produce valid files', () => {
    withDir((cwd) => {
        const r = scaffoldServerPlugin(answers({ description: ' \n\t ', icon: '', platforms: ['node', 'python', 'dotnet'] }), cwd);
        JSON.parse(read(r.dir, 'package.json'));
        tomlStrings(read(r.dir, 'python/pyproject.toml'));
        assertWellFormedXml(read(r.dir, 'dotnet/Acme.Qodalis.KanbanBoard.csproj'), 'csproj');
        for (const f of eachFile(r.dir, r.files, '.cs')) assertBalancedCs(fs.readFileSync(f, 'utf-8'), f);
        if (hasPython) for (const f of eachFile(r.dir, r.files, '.py')) pythonCheck(f);
    });
});

test('READMEs: layout, run, test, publish, docs link; AGENTS.md', () => {
    withDir((cwd) => {
        const r = scaffoldServerPlugin(answers({ platforms: ['node', 'python', 'dotnet'] }), cwd);
        const root = read(r.dir, 'README.md');
        for (const text of ['python/', 'dotnet/', 'npm run build', 'npm test', 'qd login', 'qd publish', 'qodalis.platforms', 'https://cli.qodalis.com/docs/server-plugin-commands']) assert.ok(root.includes(text), `root README: ${text}`);
        const py = read(r.dir, 'python/README.md');
        for (const text of ['pip install -e', 'pytest', 'python -m build', 'twine upload', 'qd publish', 'server-plugin-commands']) assert.ok(py.includes(text), `python README: ${text}`);
        const cs = read(r.dir, 'dotnet/README.md');
        for (const text of ['dotnet build', 'dotnet test', 'dotnet pack', 'dotnet nuget push', 'qd publish', 'server-plugin-commands']) assert.ok(cs.includes(text), `dotnet README: ${text}`);
        assert.match(read(r.dir, 'AGENTS.md'), /qodalis/);
    });
    withDir((cwd) => {
        const r = scaffoldServerPlugin(answers(), cwd);
        const root = read(r.dir, 'README.md');
        assert.ok(!root.includes('Other platforms'));
        assert.ok(!root.includes('python/'));
    });
});

test('an existing folder is EEXIST and left untouched', () => {
    withDir((cwd) => {
        const dir = path.join(cwd, 'qodalis-server-plugin-kanban-board');
        fs.mkdirSync(dir);
        fs.writeFileSync(path.join(dir, 'mine.txt'), 'keep');
        assert.throws(
            () => scaffoldServerPlugin(answers(), cwd),
            (err) => err instanceof QdError && err.code === 'EEXIST',
        );
        assert.deepEqual(fs.readdirSync(dir), ['mine.txt']);
    });
});
