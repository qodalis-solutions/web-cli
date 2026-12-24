// Writes the command reference of `qd` as JSON for the docs site (apps/docs renders it at runtime):
//   node packages/qodalis-cli/scripts/generate-reference.mjs           write apps/docs/src/assets/qd/command-reference.json
//   node packages/qodalis-cli/scripts/generate-reference.mjs --check   fail when the committed file differs
// Reads the BUILT api (dist/qodalis/api.js, `nx build qodalis-cli`); the test tests/reference-sync.test.ts
// compares the same output, made from the sources, with the committed file.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const apiFile = join(root, 'dist/qodalis/api.js');
const outFile = join(root, 'apps/docs/src/assets/qd/command-reference.json');

if (!existsSync(apiFile)) {
    console.error(`${relative(root, apiFile)} not found: run "npx nx build qodalis-cli" first (or "pnpm run qd:reference").`);
    process.exit(1);
}
const { renderReferenceJson } = createRequire(import.meta.url)(apiFile);

// The version is left out: it changes with every release and the docs do not need it.
const reference = renderReferenceJson('qd');
delete reference.version;
const text = `${JSON.stringify(reference, null, 2)}\n`;

if (process.argv.includes('--check')) {
    const current = existsSync(outFile) ? readFileSync(outFile, 'utf8') : '';
    if (current !== text) {
        console.error(`${relative(root, outFile)} is out of date with the command table. Run: pnpm run qd:reference`);
        process.exit(1);
    }
    console.log('qd command reference is up to date.');
} else {
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, text);
    console.log(`qd command reference written to ${relative(root, outFile)}`);
}
