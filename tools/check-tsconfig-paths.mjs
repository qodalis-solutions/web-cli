/**
 * check-tsconfig-paths keeps the `paths` aliases of the tsconfig files that cannot extend `tsconfig.base.json`
 * in step with it. TypeScript replaces `paths` instead of merging it, so these files repeat aliases of the base:
 *
 *   - every alias a file shares with the base must point at the same place as the base, except the deliberate
 *     overrides in SOURCE_OVERRIDES (specs that run on the source), which must point exactly where listed;
 *   - a file in FULL_COPIES repeats the whole base: it must have every alias of it.
 *
 * The files are found by their `paths`: `apps/*` and `packages/*` tsconfig files. A new alias in the base fails
 * the full copy until it is added there; a changed target fails every file that repeats it.
 *
 *   node tools/check-tsconfig-paths.mjs [repo root]
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const FULL_COPIES = ['packages/cli/tsconfig.spec.json'];
/** file -> alias -> the repo path it points at instead of the base's `dist/` folder. */
const SOURCE_OVERRIDES = {
    'packages/cli/tsconfig.spec.json': { '@qodalis/cli': 'packages/cli/src/public-api.ts', '@qodalis/cli-testing': 'packages/testing/src/public-api.ts' },
};
const root = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..'));

/** Parses JSON with comments and trailing commas (tsconfig), leaving strings alone. */
export function parseJsonc(text) {
    let out = '';
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '"') {
            let j = i + 1;
            while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
            out += text.slice(i, j + 1);
            i = j;
        } else if (c === '/' && text[i + 1] === '/') {
            while (i < text.length && text[i] !== '\n') i++;
            out += '\n';
        } else if (c === '/' && text[i + 1] === '*') {
            i = text.indexOf('*/', i + 2) + 1;
            if (i === 0) throw new Error('unterminated comment');
        } else {
            out += c;
        }
    }
    return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

const read = (file) => parseJsonc(readFileSync(file, 'utf8'));

function targetsOf(file) {
    const options = read(file).compilerOptions ?? {};
    const from = options.baseUrl ? resolve(dirname(file), options.baseUrl) : dirname(file);
    return Object.fromEntries(Object.entries(options.paths ?? {}).map(([alias, list]) => [alias, list.map((p) => resolve(from, p))]));
}

const rel = (file) => relative(root, file).split('\\').join('/');
const baseFile = join(root, 'tsconfig.base.json');
const base = targetsOf(baseFile);
const problems = [];
let checked = 0;

const candidates = [];
for (const group of ['apps', 'packages']) {
    const dir = join(root, group);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        for (const file of readdirSync(join(dir, entry.name))) {
            if (/^tsconfig.*\.json$/.test(file)) candidates.push(join(dir, entry.name, file));
        }
    }
}
for (const file of FULL_COPIES.map((f) => join(root, f))) if (!candidates.includes(file) && existsSync(file)) candidates.push(file);

for (const file of candidates.sort()) {
    const own = targetsOf(file);
    if (!Object.keys(own).length) continue;
    checked++;
    for (const [alias, targets] of Object.entries(own)) {
        if (!base[alias]) continue; // the file's own alias
        const same = targets.length === base[alias].length && targets.every((t, i) => t === base[alias][i]);
        const override = SOURCE_OVERRIDES[rel(file)]?.[alias];
        if (override !== undefined) {
            if (targets.map(rel).join() !== override) problems.push(`${rel(file)}: "${alias}" is a source override and must point at ${override}, not ${targets.map(rel).join(', ')}`);
            continue;
        }
        if (!same) problems.push(`${rel(file)}: "${alias}" points at ${targets.map(rel).join(', ')}, the base at ${base[alias].map(rel).join(', ')}`);
    }
    if (FULL_COPIES.includes(rel(file))) {
        for (const alias of Object.keys(base)) if (!own[alias]) problems.push(`${rel(file)}: the alias "${alias}" of tsconfig.base.json is missing (the file repeats every alias of the base)`);
    }
}

if (problems.length) {
    console.error(`check-tsconfig-paths: ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  ${p}`).join('\n')}`);
    process.exit(1);
}
console.log(`check-tsconfig-paths: ${checked} tsconfig files agree with tsconfig.base.json.`);
