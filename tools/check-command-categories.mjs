#!/usr/bin/env node
/**
 * Fails when a top-level command processor of a module in packages/ is filed under something other than a standard
 * help category (`CliCommandCategory` in cli-core: the ids below), or has none.
 *
 *   node tools/check-command-categories.mjs [--root <dir>]
 *
 * It checks what is registered, not the source text: every package's entries (`src/public-api.ts`, `src/index.ts`) are
 * bundled and loaded under Node (the browser stubs of the manifest tool), every exported module (an object with a
 * `processors` array) and the lazy `src/lib/commands.ts` `processors` of the package are read, and `metadata.module`
 * of each top-level processor must be a standard id. Sub-commands inherit their parent's category and are not read.
 * Commands a server sends carry `server:<host>` at run time and are not in the sources.
 */
import { build } from 'esbuild';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { STUBS } from './browser-stubs.mjs';

/** Keep in step with `CliCommandCategory` (packages/core/src/lib/models/options.ts) and the help renderer. */
export const CATEGORIES = [
    'shell', 'settings', 'files', 'text', 'network', 'encoding', 'generators', 'datetime', 'browser', 'system',
    'server', 'productivity', 'games',
];

const ENTRIES = ['src/public-api.ts', 'src/index.ts', 'src/lib/commands.ts'];
/** Packages that hold no command processors of their own. */
const SKIP = ['core', 'testing', 'qodalis-cli', 'angular-cli', 'react-cli', 'vue-cli', 'panel'];

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const args = process.argv.slice(2);
const root = args[0] === '--root' ? resolve(args[1]) : repo;

function packageDirs() {
    const found = [];
    for (const group of ['packages', 'packages/plugins']) {
        const base = join(root, group);
        if (!existsSync(base)) continue;
        for (const e of readdirSync(base, { withFileTypes: true })) {
            const dir = join(base, e.name);
            if (e.isDirectory() && !SKIP.includes(e.name) && ENTRIES.some((f) => existsSync(join(dir, f)))) found.push(dir);
        }
    }
    return found.sort();
}

async function load(dir, work) {
    const entry = join(work, 'entry.ts');
    const bundle = join(work, 'entry.mjs');
    const entries = ENTRIES.filter((f) => existsSync(join(dir, f)));
    writeFileSync(join(work, 'stubs.ts'), STUBS);
    writeFileSync(entry, `import './stubs';\n${entries.map((f, i) => `export * as e${i} from ${JSON.stringify(join(dir, f))};`).join('\n')}\n`);
    await build({
        entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', outfile: bundle, logLevel: 'silent',
        alias: {
            '@qodalis/cli-core': join(repo, 'packages/core/src/public-api.ts'),
            '@qodalis/cli': join(repo, 'packages/cli/src/public-api.ts'),
        },
        loader: { '.wasm': 'empty', '.css': 'empty', '.scss': 'empty', '.svg': 'empty' },
        banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    });
    return import(pathToFileURL(bundle).href);
}

const problems = [];
let checked = 0;
for (const dir of packageDirs()) {
    const shown = relative(root, dir);
    const work = mkdtempSync(join(tmpdir(), 'check-categories-'));
    try {
        const ns = await load(dir, work);
        const lists = [];
        for (const exports of Object.values(ns)) {
            for (const [name, value] of Object.entries(exports)) {
                if (Array.isArray(value?.processors)) lists.push([`module ${name}`, value.processors]);
                else if (name === 'processors' && Array.isArray(value)) lists.push(['commands.ts', value]);
            }
        }
        for (const [where, processors] of lists) {
            for (const p of processors) {
                checked++;
                const id = p?.metadata?.module;
                if (!CATEGORIES.includes(id)) {
                    const got = id === undefined ? 'no `module`' : `module '${id}'`;
                    problems.push(`${shown} (${where}): command '${p?.command}' has ${got}, not a standard category (${CATEGORIES.join(', ')})`);
                }
            }
        }
    } catch (e) {
        problems.push(`${shown}: cannot load: ${String(e?.errors?.[0]?.text ?? e?.message ?? e).split('\n')[0]}`);
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
}

if (problems.length) {
    console.error(`Command categories:\n${problems.map((p) => '  ' + p).join('\n')}`);
    process.exit(1);
}
console.log(`Every top-level command (${checked}) of every module is filed under a standard category.`);
