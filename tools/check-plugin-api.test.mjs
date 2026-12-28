/** check-plugin-api fails a publishable plugin without `qodalis.apiVersion` equal to the repo's API version. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tool = join(root, 'tools/check-plugin-api.mjs');

function fixture(packages) {
    const dir = mkdtempSync(join(tmpdir(), 'check-plugin-api-'));
    mkdirSync(join(dir, 'tools'), { recursive: true });
    writeFileSync(join(dir, 'tools/inject-versions.js'), 'export const API_VERSION = 3;\n');
    for (const [name, pkg] of Object.entries(packages)) {
        mkdirSync(join(dir, 'packages/plugins', name), { recursive: true });
        writeFileSync(join(dir, 'packages/plugins', name, 'package.json'), JSON.stringify({ name: `@qodalis/cli-${name}`, ...pkg }));
    }
    return dir;
}
const run = (dir) => spawnSync('node', [tool, dir], { encoding: 'utf8' });
const plugin = (qodalis) => ({ keywords: ['qodalis-cli-plugin'], ...(qodalis ? { qodalis } : {}) });

test('passes plugins on the repo API version with a category', () => {
    const result = run(fixture({ a: plugin({ apiVersion: 3, category: 'tools' }) }));
    assert.equal(result.status, 0, result.stderr);
});

test('fails a plugin without the block', () => {
    const result = run(fixture({ a: plugin() }));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /@qodalis\/cli-a: "qodalis.apiVersion" is undefined/);
});

test('fails an older API version and an unknown category', () => {
    const result = run(fixture({ a: plugin({ apiVersion: 2, category: 'misc' }) }));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /apiVersion" is 2, expected 3/);
    assert.match(result.stderr, /category" is "misc"/);
});

test('ignores packages that are not plugins (no keyword) and private ones', () => {
    const result = run(fixture({ a: { keywords: ['preset'] }, b: { ...plugin(), private: true } }));
    assert.equal(result.status, 0, result.stderr);
});
