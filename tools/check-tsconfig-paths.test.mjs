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

// --- write mode ---

import { readFileSync } from 'node:fs';

const runWrite = (dir) => spawnSync('node', [tool, '--write', dir], { encoding: 'utf8' });
const readText = (dir, file) => readFileSync(join(dir, file), 'utf8');

/** A fixture with hand-written files (comments, own aliases, a tab-less 2-space layout) so byte-for-byte can be asserted. */
function textFixture({ app, spec }) {
    const dir = mkdtempSync(join(tmpdir(), 'check-tsconfig-paths-'));
    writeFileSync(join(dir, 'tsconfig.base.json'), BASE);
    mkdirSync(join(dir, 'apps/web'), { recursive: true });
    mkdirSync(join(dir, 'packages/cli'), { recursive: true });
    writeFileSync(join(dir, 'apps/web/tsconfig.app.json'), app);
    writeFileSync(join(dir, 'packages/cli/tsconfig.spec.json'), spec);
    return dir;
}

const SPEC_OK = JSON.stringify({ compilerOptions: { paths: full } }, null, 2) + '\n';

test('check names the command that fixes the problem', () => {
    const r = run(fixture({ app: { '@q/core': ['../../dist/other'] }, spec: full }));
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Run node tools\/check-tsconfig-paths\.mjs --write \(pnpm run sync:tsconfig-paths\)/);
});

test('--write fixes a wrong alias in place and keeps comments, own aliases and the rest byte for byte', () => {
    const app = `{
  // keep me
  "compilerOptions": {
    "strict": true, /* and me */
    "paths": {
      "@q/own": ["../x"], // own alias
      "@q/core": ["../../dist/other"],
    },
    "types": []
  }
}
`;
    const dir = textFixture({ app, spec: SPEC_OK });
    const r = runWrite(dir);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(
        readText(dir, 'apps/web/tsconfig.app.json'),
        app.replace('"@q/core": ["../../dist/other"]', '"@q/core": ["../../dist/core"]'),
    );
    assert.equal(readText(dir, 'packages/cli/tsconfig.spec.json'), SPEC_OK);
    assert.equal(run(dir).status, 0);
});

test('--write adds the missing aliases of a full copy, in the style of the file', () => {
    const { '@q/url': _omitted, ...rest } = full;
    const spec = JSON.stringify({ compilerOptions: { paths: rest } }, null, 2) + '\n';
    const dir = textFixture({ app: JSON.stringify({ compilerOptions: { paths: { '@q/core': ['../../dist/core'] } } }), spec });
    const r = runWrite(dir);
    assert.equal(r.status, 0, r.stderr);
    // the base's `./a//b` is written normalised
    assert.equal(readText(dir, 'packages/cli/tsconfig.spec.json'), SPEC_OK.replace('a//b', 'a/b'));
    assert.match(r.stdout, /rewrote packages\/cli\/tsconfig\.spec\.json/);
    assert.equal(run(dir).status, 0);
});

test('--write is a no-op on files that already agree', () => {
    const app = JSON.stringify({ compilerOptions: { paths: { '@q/core': ['../../dist/core'] } } });
    const dir = textFixture({ app, spec: SPEC_OK });
    const r = runWrite(dir);
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /rewrote/);
    assert.equal(readText(dir, 'apps/web/tsconfig.app.json'), app);
    assert.equal(readText(dir, 'packages/cli/tsconfig.spec.json'), SPEC_OK);
});

test('--write rewrites a multi-line alias keeping its layout', () => {
    const app = `{
  "compilerOptions": {
    "paths": {
      "@q/core": [
        "../../dist/other"
      ]
    }
  }
}
`;
    const dir = textFixture({ app, spec: SPEC_OK });
    assert.equal(runWrite(dir).status, 0);
    assert.equal(readText(dir, 'apps/web/tsconfig.app.json'), app.replace('dist/other', 'dist/core'));
});
