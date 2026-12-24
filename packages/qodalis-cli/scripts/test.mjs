// Runs tests/*.test.ts with node:test: bundles each file with esbuild into .test-out, runs `node --test`,
// removes the folder. Extra arguments (nx/pnpm pass Karma flags such as --watch=false) are ignored.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const testsDir = join(root, 'tests');
const outDir = join(root, '.test-out');

const entries = readdirSync(testsDir)
    .filter((file) => file.endsWith('.test.ts'))
    .map((file) => join(testsDir, file));

async function runTests() {
    try {
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    await build({
        entryPoints: entries,
        outdir: outDir,
        bundle: true,
        platform: 'node',
        format: 'cjs',
        target: 'node18',
        logLevel: 'warning',
        // the tests never load the interactive prompts; keep them (and esbuild, which cannot be bundled) out of the bundles
        external: ['@inquirer/prompts', 'esbuild'],
    });
    const result = spawnSync(process.execPath, ['--test', ...entries.map((file) => join(outDir, file.slice(testsDir.length + 1).replace(/\.ts$/, '.js')))], {
        stdio: 'inherit',
        cwd: root,
    });
    return result.status ?? 1;
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

process.exit(await runTests());
