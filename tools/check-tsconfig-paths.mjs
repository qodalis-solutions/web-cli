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
 *   node tools/check-tsconfig-paths.mjs [repo root]            check (CI)
 *   node tools/check-tsconfig-paths.mjs --write [repo root]    rewrite those `paths` from tsconfig.base.json (pnpm run sync:tsconfig-paths)
 *
 * Write mode edits only the wrong or missing aliases, in place: comments and the rest of each file stay byte for byte,
 * and aliases that are already right are not touched. An alias only a file has (not in the base) is left alone.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const FULL_COPIES = ['packages/cli/tsconfig.spec.json'];
/** file -> alias -> the repo path it points at instead of the base's `dist/` folder. */
const SOURCE_OVERRIDES = {
    'packages/cli/tsconfig.spec.json': { '@qodalis/cli': 'packages/cli/src/public-api.ts', '@qodalis/cli-testing': 'packages/testing/src/public-api.ts' },
};
const args = process.argv.slice(2);
const WRITE = args.includes('--write');
const root = resolve(args.find((a) => !a.startsWith('--')) ?? join(dirname(fileURLToPath(import.meta.url)), '..'));
const FIX = 'node tools/check-tsconfig-paths.mjs --write (pnpm run sync:tsconfig-paths)';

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


/**
 * Finds the `"paths": { ... }` object of a tsconfig text without changing it: the span of every alias value
 * (the `[...]` after `"alias":`). Comments and strings are skipped, not parsed away.
 */
export function scanPaths(text) {
    let i = 0;
    const skip = () => {
        for (;;) {
            if (/\s/.test(text[i] ?? '')) i++;
            else if (text[i] === '/' && text[i + 1] === '/') while (i < text.length && text[i] !== '\n') i++;
            else if (text[i] === '/' && text[i + 1] === '*') i = text.indexOf('*/', i + 2) + 2;
            else return;
        }
    };
    const string = () => {
        const start = i++;
        while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
        return { value: JSON.parse(text.slice(start, ++i)), start };
    };
    /** Skips a value starting at i (string, array, object or literal). */
    const value = () => {
        skip();
        if (text[i] === '"') return string();
        if (text[i] === '[' || text[i] === '{') {
            let depth = 0;
            do {
                if (text[i] === '"') string();
                else if (text[i] === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) skip();
                else {
                    if (text[i] === '[' || text[i] === '{') depth++;
                    else if (text[i] === ']' || text[i] === '}') depth--;
                    i++;
                }
            } while (depth > 0 && i < text.length);
            return;
        }
        while (i < text.length && !/[\s,}\]]/.test(text[i])) i++;
    };
    while (i < text.length) {
        skip();
        if (text[i] !== '"') {
            i++;
            continue;
        }
        const key = string();
        skip();
        if (key.value !== 'paths' || text[i] !== ':') continue;
        i++;
        skip();
        if (text[i] !== '{') continue;
        i++;
        const entries = [];
        for (;;) {
            skip();
            if (text[i] === ',') {
                i++;
                continue;
            }
            if (text[i] === '}' || i >= text.length) break;
            const alias = string();
            skip();
            i++; // the colon
            skip();
            const valueStart = i;
            value();
            entries.push({ alias: alias.value, keyStart: alias.start, valueStart, valueEnd: i });
        }
        return { entries };
    }
    return null;
}

/** The leading whitespace of the line containing `index`. */
const indentAt = (text, index) => /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', index - 1) + 1))[0];

/** Renders `["a", "b"]` in the style of `like` (an array text): one line, or one item per line. */
function renderArray(targets, like, keyIndent, unit) {
    if (!like.includes('\n')) return `[${targets.map((t) => JSON.stringify(t)).join(', ')}]`;
    const inner = keyIndent + unit;
    return `[\n${targets.map((t) => `${inner}${JSON.stringify(t)}`).join(',\n')}\n${keyIndent}]`;
}

const toRelative = (from, abs) => {
    const r = relative(from, abs).split('\\').join('/') || '.';
    return r.startsWith('.') ? r : `./${r}`;
};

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

/** The absolute targets an alias of the base must have in `file`: the base's, or the file's source override. */
function expectedTargets(file, alias) {
    const override = SOURCE_OVERRIDES[rel(file)]?.[alias];
    return override !== undefined ? [resolve(root, override)] : base[alias];
}

/** The text edits ({ start, end, text }) that make a file's `paths` agree with the base. */
function editsFor(file, own) {
    const text = readFileSync(file, 'utf8');
    const scan = scanPaths(text);
    if (!scan?.entries.length) return [];
    const options = read(file).compilerOptions ?? {};
    const from = options.baseUrl ? resolve(dirname(file), options.baseUrl) : dirname(file);
    const last = scan.entries[scan.entries.length - 1];
    const keyIndent = indentAt(text, last.keyStart);
    const lastValue = text.slice(last.valueStart, last.valueEnd);
    const itemLine = /\n([ \t]*)\S/.exec(lastValue);
    const unit = (itemLine && itemLine[1].slice(keyIndent.length)) || '  ';
    const edits = [];
    for (const entry of scan.entries) {
        if (!base[entry.alias]) continue; // the file's own alias
        const want = expectedTargets(file, entry.alias);
        const have = own[entry.alias];
        if (have.length === want.length && have.every((t, i) => t === want[i])) continue;
        const old = text.slice(entry.valueStart, entry.valueEnd);
        edits.push({ start: entry.valueStart, end: entry.valueEnd, text: renderArray(want.map((t) => toRelative(from, t)), old, indentAt(text, entry.keyStart), unit) });
    }
    if (FULL_COPIES.includes(rel(file))) {
        const added = Object.keys(base)
            .filter((alias) => !own[alias])
            .map((alias) => `,\n${keyIndent}${JSON.stringify(alias)}: ${renderArray(expectedTargets(file, alias).map((t) => toRelative(from, t)), lastValue, keyIndent, unit)}`);
        if (added.length) edits.push({ start: last.valueEnd, end: last.valueEnd, text: added.join('') });
    }
    return edits;
}

const rewritten = [];
for (const file of candidates.sort()) {
    let own = targetsOf(file);
    if (!Object.keys(own).length) continue;
    checked++;
    if (WRITE) {
        const edits = editsFor(file, own);
        if (edits.length) {
            let text = readFileSync(file, 'utf8');
            for (const e of edits.sort((a, b) => b.start - a.start)) text = text.slice(0, e.start) + e.text + text.slice(e.end);
            writeFileSync(file, text);
            rewritten.push(rel(file));
            own = targetsOf(file);
        }
    }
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
    console.error(`check-tsconfig-paths: ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  ${p}`).join('\n')}\nRun ${FIX} to rewrite the paths from tsconfig.base.json.`);
    process.exit(1);
}
if (rewritten.length) console.log(`check-tsconfig-paths: rewrote ${rewritten.join(', ')}`);
console.log(`check-tsconfig-paths: ${checked} tsconfig files agree with tsconfig.base.json.`);
