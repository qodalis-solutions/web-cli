/**
 * check-size counts the entry chunk and the chunks it imports statically, never the dynamic ones, and fails (exit 1)
 * when a size is over a non-null budget unless --report is given.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const tool = join(dirname(fileURLToPath(import.meta.url)), 'check-size.mjs');

/** A fixture whose entry imports module A statically and module B dynamically; each holds ~20 KB of incompressible text. */
function fixture(budgetGzip) {
    const dir = mkdtempSync(join(tmpdir(), 'check-size-'));
    writeFileSync(join(dir, 'a.mjs'), `export const a = '${randomBytes(10000).toString('hex')}';\n`);
    writeFileSync(join(dir, 'b.mjs'), `export const b = '${randomBytes(10000).toString('hex')}';\n`);
    writeFileSync(
        join(dir, 'entry.mjs'),
        `import { a } from './a.mjs';\nconsole.log(a);\nimport('./b.mjs').then((m) => console.log(m.b));\n`,
    );
    const config = join(dir, 'budget.json');
    writeFileSync(config, JSON.stringify({ entries: [{ name: 'fixture', entry: join(dir, 'entry.mjs'), external: [], budgetGzip }] }));
    return { dir, config };
}

function run(config, ...flags) {
    const result = spawnSync(process.execPath, [tool, '--config', config, ...flags], { encoding: 'utf8' });
    return { code: result.status, out: result.stdout + result.stderr };
}

/** The gzip bytes the table prints for the fixture row. */
function gzipBytes(out) {
    const match = out.match(/^fixture\s+(\d+)\s/m);
    assert.ok(match, `no fixture row in:\n${out}`);
    return Number(match[1]);
}

test('counts the statically imported module and leaves out the dynamic one', () => {
    const { dir, config } = fixture(null);
    try {
        const { code, out } = run(config);
        assert.equal(code, 0, out);
        const bytes = gzipBytes(out);
        // A is ~20 KB of hex (gzip ~10 KB); with B in it the size would be ~20 KB
        assert.ok(bytes > 8000, `A is not counted: ${bytes}`);
        assert.ok(bytes < 14000, `B is counted: ${bytes}`);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('measures the entry, not a lazily loaded module that sorts before it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-size-'));
    try {
        writeFileSync(join(dir, 'aaa-lazy.mjs'), `export const lazy = '${randomBytes(10000).toString('hex')}';\n`);
        writeFileSync(join(dir, 'small.mjs'), `export const small = 'x';\n`);
        writeFileSync(
            join(dir, 'zzz-entry.mjs'),
            `import { small } from './small.mjs';\nconsole.log(small);\nimport('./aaa-lazy.mjs').then((m) => console.log(m.lazy));\n`,
        );
        const config = join(dir, 'budget.json');
        writeFileSync(config, JSON.stringify({ entries: [{ name: 'fixture', entry: join(dir, 'zzz-entry.mjs'), external: [], budgetGzip: null }] }));
        const { code, out } = run(config);
        assert.equal(code, 0, out);
        assert.ok(gzipBytes(out) < 1000, `the lazy module is counted or the entry is missed: ${gzipBytes(out)}`);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('exits 1 and names the entry when no output matches it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-size-'));
    try {
        // A directory entry resolves to its index file, so no output carries the configured path
        mkdirSync(join(dir, 'pkg'));
        writeFileSync(join(dir, 'pkg', 'index.js'), 'console.log(1);\n');
        const config = join(dir, 'budget.json');
        writeFileSync(config, JSON.stringify({ entries: [{ name: 'fixture', entry: join(dir, 'pkg'), external: [], budgetGzip: null }] }));
        const { code, out } = run(config);
        assert.equal(code, 1, out);
        assert.match(out, /check-size: no output for the entry "fixture"/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('exits 1 over a budget, and 0 with --report', () => {
    const { dir, config } = fixture(1);
    try {
        assert.equal(run(config).code, 1);
        assert.equal(run(config, '--report').code, 0);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('exits 0 under a budget', () => {
    const { dir, config } = fixture(100000);
    try {
        assert.equal(run(config).code, 0);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

/** An entry that re-exports the aliased workspace package @qodalis/cli-core, with the given external list. */
function aliasFixture(external) {
    const dir = mkdtempSync(join(tmpdir(), 'check-size-'));
    writeFileSync(join(dir, 'entry.mjs'), `export * from '@qodalis/cli-core';\n`);
    const config = join(dir, 'budget.json');
    writeFileSync(config, JSON.stringify({ entries: [{ name: 'fixture', entry: join(dir, 'entry.mjs'), external, budgetGzip: null }] }));
    return { dir, config };
}

for (const [label, external] of [
    ['by name', ['@qodalis/cli-core']],
    ['by scope pattern', ['@qodalis/*']],
]) {
    test(`a workspace package declared external ${label} is not bundled, though it is aliased`, () => {
        const { dir, config } = aliasFixture(external);
        try {
            const { code, out } = run(config);
            assert.equal(code, 0, out);
            assert.ok(gzipBytes(out) < 1000, `the package was bundled: ${gzipBytes(out)}`);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
}

test('a workspace package that is not external is bundled from its sources', () => {
    const { dir, config } = aliasFixture([]);
    try {
        const { code, out } = run(config);
        assert.equal(code, 0, out);
        assert.ok(gzipBytes(out) > 10000, `the package was not bundled: ${gzipBytes(out)}`);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('refuses an external pattern with a wildcard it cannot honor', () => {
    const { dir, config } = aliasFixture(['@qodalis/cli-*']);
    try {
        const { code, out } = run(config);
        assert.equal(code, 1, out);
        assert.match(out, /external pattern "@qodalis\/cli-\*".*not supported/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('names the missing build output and the command that makes it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-size-'));
    try {
        writeFileSync(join(dir, 'entry.mjs'), `export { CliComponent } from '@qodalis/angular-cli';\n`);
        const config = join(dir, 'budget.json');
        writeFileSync(config, JSON.stringify({ entries: [{ name: 'fixture', entry: join(dir, 'entry.mjs'), external: [], budgetGzip: null }] }));
        const result = spawnSync(process.execPath, [tool, '--config', config], {
            encoding: 'utf8',
            env: { ...process.env, CHECK_SIZE_DIST: join(dir, 'dist') },
        });
        assert.equal(result.status, 1);
        assert.match(result.stderr, /check-size: "fixture" needs dist\/angular-cli\/fesm2022\/qodalis-angular-cli\.mjs, which is missing: run `pnpm exec nx build angular-cli` first/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
