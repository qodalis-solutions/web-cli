/**
 * check-plugin-api keeps every publishable plugin on the repo's API version: a package under `packages/plugins`
 * with the keyword `qodalis-cli-plugin` must declare `qodalis.apiVersion` equal to `API_VERSION` (tools/inject-versions.js)
 * and a store category. Without the block the Plugin store files the version as API 2 and a terminal refuses `pkg add`.
 *
 *   node tools/check-plugin-api.mjs [repo root]
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CATEGORIES = ['tools', 'data', 'games', 'language', 'server', 'other'];
const root = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..'));

const source = readFileSync(join(root, 'tools/inject-versions.js'), 'utf8');
const apiVersion = Number(/API_VERSION\s*=\s*(\d+)/.exec(source)?.[1]);
if (!apiVersion) {
    console.error('check-plugin-api: no API_VERSION in tools/inject-versions.js');
    process.exit(1);
}

const dir = join(root, 'packages/plugins');
const problems = [];
let checked = 0;
for (const name of readdirSync(dir).sort()) {
    const file = join(dir, name, 'package.json');
    if (!existsSync(file)) continue;
    const pkg = JSON.parse(readFileSync(file, 'utf8'));
    if (pkg.private || !(pkg.keywords ?? []).includes('qodalis-cli-plugin')) continue;
    checked++;
    const block = pkg.qodalis;
    if (block?.apiVersion !== apiVersion) {
        problems.push(`${pkg.name}: "qodalis.apiVersion" is ${JSON.stringify(block?.apiVersion)}, expected ${apiVersion}`);
    }
    if (!CATEGORIES.includes(block?.category)) {
        problems.push(`${pkg.name}: "qodalis.category" is ${JSON.stringify(block?.category)}, expected one of ${CATEGORIES.join(', ')}`);
    }
}

if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
}
console.log(`check-plugin-api: ${checked} plugins declare apiVersion ${apiVersion}`);
