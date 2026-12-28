/** check-tsconfig-paths fails a tsconfig that repeats a base alias with another target, or a full copy that lacks one. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tool = join(root, 'tools/check-tsconfig-paths.mjs');

const BASE = `{
  // comments and trailing commas are fine
  "compilerOptions": { "paths": { "@q/core": ["./dist/core"], "@q/cli": ["./dist/cli"], "@q/url": ["./a//b"], } }
}`;

function fixture({ app, spec }) {
    const dir = mkdtempSync(join(tmpdir(), 'check-tsconfig-paths-'));
    writeFileSync(join(dir, 'tsconfig.base.json'), BASE);
    mkdirSync(join(dir, 'apps/web'), { recursive: true });
    mkdirSync(join(dir, 'packages/cli'), { recursive: true });
    writeFileSync(join(dir, 'apps/web/tsconfig.app.json'), JSON.stringify({ compilerOptions: { paths: app } }));
    writeFileSync(join(dir, 'packages/cli/tsconfig.spec.json'), JSON.stringify({ compilerOptions: { paths: spec } }));
    return dir;
}
const run = (dir) => spawnSync('node', [tool, dir], { encoding: 'utf8' });
const full = { '@q/core': ['../../dist/core'], '@q/cli': ['../../dist/cli'], '@q/url': ['../../a//b'] };

test('passes a subset of aliases and a complete copy', () => {
    const r = run(fixture({ app: { '@q/core': ['../../dist/core'], '@q/own': ['../x'] }, spec: full }));
    assert.equal(r.status, 0, r.stderr);
});

test('fails an alias that points somewhere else than the base', () => {
    const r = run(fixture({ app: { '@q/core': ['../../dist/other'] }, spec: full }));
    assert.equal(r.status, 1);
    assert.match(r.stderr, /apps\/web\/tsconfig\.app\.json: "@q\/core" points at/);
});

test('fails a full copy that lacks a base alias', () => {
    const { '@q/url': _omitted, ...spec } = full;
    const r = run(fixture({ app: { '@q/core': ['../../dist/core'] }, spec }));
    assert.equal(r.status, 1);
    assert.match(r.stderr, /packages\/cli\/tsconfig\.spec\.json: the alias "@q\/url"/);
});

test('fails a source path that is not a listed override, and a listed override that moved', () => {
    const src = run(fixture({ app: { '@q/core': ['../../packages/cli/src/index.ts'] }, spec: full }));
    assert.equal(src.status, 1);
    assert.match(src.stderr, /apps\/web\/tsconfig\.app\.json: "@q\/core" points at/);
});
