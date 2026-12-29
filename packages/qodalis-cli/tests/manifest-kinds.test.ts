import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { checkManifest, errorsOf, warningsOf } from '../src/publish/manifest';

const all = () => true;
const base = { version: '1.0.0', description: 'd' };
const fields = (manifest: Record<string, unknown>, exists = all) => errorsOf(checkManifest(manifest, exists)).map((p) => p.field);

const consolePkg = (block: Record<string, unknown> = {}) => ({ ...base, name: '@acme/console-x', keywords: ['qodalis-console-plugin'], qodalis: { kind: 'console', consoleApi: 1, title: 'X', icon: '📄', ...block } });
const serverPkg = (block: Record<string, unknown> = {}) => ({ ...base, name: '@acme/server-plugin-x', keywords: ['qodalis-server-plugin'], qodalis: { kind: 'server', plugin: 'x', title: 'X', icon: '🧩', entry: 'dist/plugin.js', autoInstall: true, ...block } });

test('console: a complete block is clean', () => {
    const report = checkManifest(consolePkg(), all);
    assert.deepEqual(report.problems, []);
    assert.equal(report.kind, 'console');
    assert.equal(report.entry, 'dist/extension.js');
});

test('console: consoleApi, title, icon, serverPackages and config are checked', () => {
    assert.deepEqual(fields(consolePkg({ consoleApi: 0 })), ['qodalis.consoleApi']);
    assert.deepEqual(fields(consolePkg({ consoleApi: '1' })), ['qodalis.consoleApi']);
    assert.deepEqual(fields(consolePkg({ title: '' })), ['qodalis.title']);
    assert.deepEqual(fields(consolePkg({ icon: 3 })), ['qodalis.icon']);
    assert.deepEqual(fields(consolePkg({ serverPackages: 'x' })), ['qodalis.serverPackages']);
    assert.deepEqual(fields(consolePkg({ serverPackages: ['@acme/server-plugin-x'] })), []);
    assert.deepEqual(fields(consolePkg({ serverPackages: { node: 'a', python: 'b', dotnet: 'C' } })), []);
    assert.deepEqual(fields(consolePkg({ serverPackages: { ruby: 'a' } })), ['qodalis.serverPackages']);
    const entry = { key: 'mode', label: 'Mode', type: 'enum', default: 'a', validation: { options: ['a', 'b'] } };
    assert.deepEqual(fields(consolePkg({ config: { entries: [entry] } })), []);
    assert.deepEqual(fields(consolePkg({ config: { entries: [entry, entry] } })), ['qodalis.config']);
    assert.deepEqual(fields(consolePkg({ config: { entries: [{ ...entry, type: 'secret' }] } })), ['qodalis.config'], 'a page runs in the browser');
    assert.deepEqual(fields(consolePkg({ config: { entries: [{ key: '1bad', type: 'string' }] } })), ['qodalis.config']);
    assert.deepEqual(fields(consolePkg({ config: { entries: [{ key: 'k', type: 'enum' }] } })), ['qodalis.config']);
    assert.deepEqual(fields(consolePkg({ config: 'x' })), ['qodalis.config']);
});

test('console: a missing extension file is an error; consoleApi and title may be left out', () => {
    assert.deepEqual(fields(consolePkg(), () => false), ['qodalis.extension']);
    assert.deepEqual(checkManifest(consolePkg({ title: undefined, consoleApi: undefined }), all).problems, []);
});

test('server: a complete block is clean and reports the entry', () => {
    const report = checkManifest(serverPkg({ platforms: { python: 'acme-qodalis-x', dotnet: 'Acme.Qodalis.X' }, requires: { users: '>=1.0', jobs: { range: '*', order: 'before' } }, optional: { audit: '*' }, provides: ['kanban.boards'], requiresCapability: ['auth'] }), all);
    assert.deepEqual(report.problems, []);
    assert.equal(report.kind, 'server');
    assert.equal(report.entry, 'dist/plugin.js');
});

test('server: plugin id, platforms, entry, autoInstall, dependencies and config are checked', () => {
    assert.deepEqual(fields(serverPkg({ plugin: 'Bad Id' })), ['qodalis.plugin']);
    assert.deepEqual(fields(serverPkg({ title: 5 })), ['qodalis.title']);
    assert.deepEqual(fields(serverPkg({ platforms: 'python' })), ['qodalis.platforms']);
    assert.deepEqual(fields(serverPkg({ platforms: { ruby: 'x' } })), ['qodalis.platforms']);
    assert.deepEqual(fields(serverPkg({ platforms: { python: '' } })), ['qodalis.platforms']);
    assert.deepEqual(fields(serverPkg({ entry: 'dist/plugin.ts' })), ['qodalis.entry']);
    assert.deepEqual(fields(serverPkg({ entry: '../x.js' })), ['qodalis.entry']);
    assert.deepEqual(fields(serverPkg({ entry: 'dist/plugin.cjs' })), []);
    assert.deepEqual(fields(serverPkg(), () => false), ['qodalis.entry']);
    assert.deepEqual(fields(serverPkg({ autoInstall: 'yes' })), ['qodalis.autoInstall']);
    assert.deepEqual(fields(serverPkg({ requires: ['users'] })), ['qodalis.requires']);
    assert.deepEqual(fields(serverPkg({ requires: { 'Not Id': '*' } })), ['qodalis.requires']);
    assert.deepEqual(fields(serverPkg({ optional: { users: 1 } })), ['qodalis.optional']);
    assert.deepEqual(fields(serverPkg({ provides: ['Bad Cap'] })), ['qodalis.provides']);
    const secret = { key: 'token', label: 'T', type: 'secret' };
    assert.deepEqual(fields(serverPkg({ config: { entries: [secret] } })), [], 'secrets are for server plugins');
    assert.deepEqual(fields(serverPkg({ config: [secret] })), []);
    assert.deepEqual(fields(serverPkg({ config: { entries: 'x' } })), ['qodalis.config']);
});

test('server: autoInstall without an entry is a warning; the keyword is required', () => {
    const noEntry = serverPkg({ entry: undefined });
    assert.deepEqual(fields(noEntry), []);
    assert.deepEqual(warningsOf(checkManifest(noEntry, all)).map((p) => p.field), ['qodalis.autoInstall']);
    assert.deepEqual(fields({ ...serverPkg(), keywords: [] }), ['keywords']);
});

test('store rules: declared css missing, .mjs entry, platform names, plugin id, consoleApi range', () => {
    assert.deepEqual(fields(consolePkg({ extension: { js: 'dist/e.js', css: 'dist/e.css' } }), (f) => f === 'dist/e.js'), ['qodalis.extension']);
    assert.deepEqual(fields(consolePkg({ consoleApi: 1000 })), ['qodalis.consoleApi']);
    assert.deepEqual(fields(consolePkg({ consoleApi: 999 })), []);
    assert.deepEqual(fields(serverPkg({ entry: 'dist/plugin.mjs' })), ['qodalis.entry']);
    assert.deepEqual(fields(serverPkg({ plugin: '1kanban' })), [], 'the store accepts a leading digit');
    assert.deepEqual(fields(serverPkg({ plugin: 'a'.repeat(65) })), ['qodalis.plugin']);
    assert.deepEqual(fields(serverPkg({ plugin: '-x' })), ['qodalis.plugin']);
    for (const bad of [{ python: 'qodalis-cli-x' }, { python: 'Qodalis_CLI.x' }, { python: 'qodalis.cli-qodalis-x' }, { python: '-x' }, { python: 'a~b' }, { dotnet: 'Qodalis.Server.X' }, { dotnet: 'qodalis.cli' }, { dotnet: 'bad id' }]) {
        assert.deepEqual(fields(serverPkg({ platforms: bad })), ['qodalis.platforms'], JSON.stringify(bad));
    }
    assert.deepEqual(fields(serverPkg({ platforms: { python: 'acme-qodalis-x', dotnet: '1Acme.Qodalis.X' } })), []);
});
