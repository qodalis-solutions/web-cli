/**
 * check-command-categories keeps the top-level commands of every module under a standard help category. It reads what
 * the modules register, so a class, an object literal and a lazy `commands.ts` are all seen, and a module that is not
 * exported or has the wrong category is reported.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tool = join(root, 'tools/check-command-categories.mjs');
const run = (...args) => spawnSync('node', [tool, ...args], { encoding: 'utf8' });

/** A repo with one plugin whose `src/public-api.ts` is `source`. */
function fixture(source, file = 'src/public-api.ts') {
    const dir = mkdtempSync(join(tmpdir(), 'check-categories-'));
    const pkg = join(dir, 'packages/plugins/demo', file.replace(/\/[^/]+$/, ''));
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(dir, 'packages/plugins/demo', file), source);
    return dir;
}

const klass = (metadata) =>
    `class Demo { command = 'demo'; ${metadata} }\nexport const demoModule = { name: 'demo', processors: [new Demo()] };\n`;
const literal = (metadata) =>
    `export const demoModule = { name: 'demo', processors: [{ command: 'demo', ${metadata} }] };\n`;

function check(source, file) {
    const dir = fixture(source, file);
    try {
        return run('--root', dir);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

test('the repository files every top-level command under a standard category', () => {
    const r = run();
    assert.equal(r.status, 0, r.stderr);
});

test('a standard category passes (class, object literal and lazy commands.ts)', () => {
    assert.equal(check(klass("metadata = { module: 'text' };")).status, 0);
    assert.equal(check(literal("metadata: { module: 'text' }")).status, 0);
    assert.equal(check("export const processors = [{ command: 'demo', metadata: { module: 'text' } }];\n", 'src/lib/commands.ts').status, 0);
});

test('sub-commands need no category of their own', () => {
    const r = check(`export const demoModule = { name: 'demo', processors: [{ command: 'demo', metadata: { module: 'text' }, processors: [{ command: 'sub' }] }] };\n`);
    assert.equal(r.status, 0, r.stderr);
});

for (const [name, source, message] of [
    ['an old category', klass("metadata = { module: 'misc' };"), "module 'misc'"],
    ['a package name', klass("metadata = { module: '@qodalis/cli-demo' };"), "module '@qodalis/cli-demo'"],
    ['no category (class)', klass('metadata = { icon: 1 };'), 'no `module`'],
    ['a missing module (no metadata)', klass(''), 'no `module`'],
    ['an object-literal processor without a category', literal("description: 'x'"), 'no `module`'],
    ['an object-literal processor with a bad category', literal("metadata: { module: 'zzz' }"), "module 'zzz'"],
    ['a readonly command', `class Demo { readonly command = 'demo'; }\nexport const demoModule = { name: 'demo', processors: [new Demo()] };\n`, 'no `module`'],
]) {
    test(`${name} fails`, () => {
        const r = check(source);
        assert.equal(r.status, 1);
        assert.match(r.stderr, new RegExp(message.replace(/[`.]/g, '\\$&')));
    });
}

test('a lazy commands.ts without a category fails', () => {
    const r = check("export const processors = [{ command: 'demo' }];\n", 'src/lib/commands.ts');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /no `module`/);
});

test('a module that cannot be loaded fails', () => {
    const r = check("export const demoModule = { processors: [ 1 + ];\n");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /cannot load/);
});
