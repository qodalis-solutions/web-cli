#!/usr/bin/env node
/**
 * Generates `src/lib/commands.manifest.ts` of a package from its real command processors.
 *
 *   node tools/build-command-manifest.mjs [--check] [<package dir> ...]
 *
 * A package's `src/lib/commands.ts` exports `processors: ICliCommandProcessor[]`. The tool bundles that file for Node
 * (cli-core aliased to source, browser globals stubbed), constructs the processors and writes what help, completion and
 * configure read about them as plain data (`CliLazyCommandManifest[]`): every function (`validator`, `onChange`, ...) is
 * dropped. Without directories: every package under packages/ and packages/plugins/ that has `src/lib/commands.ts`.
 *
 * --check writes nothing: it exits 1 and names the manifests that are missing or out of date.
 */
import { build } from 'esbuild';
import * as prettier from 'prettier';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { STUBS } from './browser-stubs.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const USAGE = 'usage: node tools/build-command-manifest.mjs [--check] [--root <dir>] [<package dir> ...]';
const args = process.argv.slice(2);
let check = false;
let scanRoot = root;
const explicit = [];
for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--check') check = true;
    else if (a === '--root') {
        if (i + 1 >= args.length) {
            console.error(`--root needs a directory\n${USAGE}`);
            process.exit(1);
        }
        scanRoot = resolve(args[++i]);
    } else if (a.startsWith('-')) {
        console.error(`Unknown option ${a}\n${USAGE}`);
        process.exit(1);
    } else explicit.push(a);
}

const COMMANDS = 'src/lib/commands.ts';
const MANIFEST = 'src/lib/commands.manifest.ts';

/** The fields of CliLazyCommandManifest in the order they are written. `processors` is handled apart. */
const FIELDS = [
    'aliases',
    'description',
    'descriptionKey',
    'longDescription',
    'examples',
    'version',
    'acceptsRawInput',
    'valueRequired',
    'extendsProcessor',
    'supportsJsonOutput',
    'metadata',
    'parameters',
    'stateConfiguration',
    'configurationOptions',
];


function packageDirs() {
    const found = [];
    for (const group of ['packages', 'packages/plugins']) {
        const base = join(scanRoot, group);
        if (!existsSync(base)) continue;
        for (const entry of readdirSync(base, { withFileTypes: true })) {
            const dir = join(base, entry.name);
            // A manifest without its commands.ts is found too: it is left behind and fails the run
            if (entry.isDirectory() && (existsSync(join(dir, COMMANDS)) || existsSync(join(dir, MANIFEST)))) found.push(dir);
        }
    }
    return found.sort();
}

function packageName(dir) {
    try {
        return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name ?? basename(dir);
    } catch {
        return basename(dir);
    }
}

class ManifestError extends Error {}

const isPlain = (v) => {
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
};

/** Plain data only: functions and undefined are dropped; anything JSON cannot hold is an error naming `path`. */
function toData(value, path, where) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) throw new ManifestError(`${where}: ${path} is ${value}, which cannot be serialized`);
        return value;
    }
    if (Array.isArray(value)) {
        const items = [];
        value.forEach((item, i) => {
            if (typeof item === 'function' || item === undefined) return;
            items.push(toData(item, `${path}[${i}]`, where));
        });
        return items;
    }
    if (typeof value === 'object' && isPlain(value)) {
        const out = {};
        for (const [key, item] of Object.entries(value)) {
            if (typeof item === 'function' || item === undefined) continue;
            out[key] = toData(item, `${path}.${key}`, where);
        }
        return out;
    }
    const kind = typeof value === 'object' ? (value.constructor?.name ?? 'object') : typeof value;
    throw new ManifestError(`${where}: ${path} is a ${kind}, which cannot be serialized as JSON`);
}

function toManifest(processor, pkg, parents = []) {
    const command = processor?.command;
    if (typeof command !== 'string' || !command) {
        throw new ManifestError(`${pkg}: a processor${parents.length ? ` of '${parents.join(' ')}'` : ''} has no \`command\``);
    }
    const where = `${pkg}: command '${[...parents, command].join(' ')}'`;
    const entry = { command };
    for (const field of FIELDS) {
        const value = processor[field];
        if (value === undefined || typeof value === 'function') continue;
        entry[field] = toData(value, field, where);
    }
    if (processor.processors?.length) {
        entry.processors = toManifests(processor.processors, pkg, [...parents, command]);
    }
    return entry;
}

/** One level of commands: a name (or alias) used twice would make two stubs collide. */
function toManifests(processors, pkg, parents = []) {
    const seen = new Set();
    return processors.map((p) => {
        const entry = toManifest(p, pkg, parents);
        for (const name of [entry.command, ...(entry.aliases ?? [])]) {
            if (seen.has(name)) {
                throw new ManifestError(`${pkg}: command '${[...parents, name].join(' ')}' is defined twice at the same level`);
            }
            seen.add(name);
        }
        return entry;
    });
}

/** The innermost `new X` frame in the bundle where X is a class declared in the package's own sources; else undefined. */
function constructorOf(error, bundle, dir) {
    const sources = [];
    const walk = (d) => {
        for (const entry of readdirSync(d, { withFileTypes: true })) {
            const f = join(d, entry.name);
            if (entry.isDirectory()) walk(f);
            else if (/\.tsx?$/.test(entry.name)) sources.push(readFileSync(f, 'utf8'));
        }
    };
    if (existsSync(join(dir, 'src'))) walk(join(dir, 'src'));
    const text = sources.join('\n');
    for (const line of String(error?.stack ?? '').split('\n')) {
        const m = /at new (\w+) \((.*)\)/.exec(line.trim());
        if (m && m[2].includes(basename(bundle)) && new RegExp(`class\\s+${m[1]}\\b`).test(text)) return m[1];
    }
    return undefined;
}

async function loadProcessors(dir, pkg, work) {
    const entry = join(work, 'entry.ts');
    const bundle = join(work, 'entry.mjs');
    writeFileSync(join(work, 'stubs.ts'), STUBS);
    writeFileSync(entry, `import './stubs';\nexport { processors } from ${JSON.stringify(join(dir, COMMANDS))};\n`);
    try {
        await build({
        entryPoints: [entry],
        bundle: true,
        platform: 'node',
        format: 'esm',
        outfile: bundle,
        logLevel: 'silent',
        alias: {
            '@qodalis/cli-core': join(root, 'packages/core/src/public-api.ts'),
            '@qodalis/cli': join(root, 'packages/cli/src/public-api.ts'),
        },
        loader: { '.wasm': 'empty', '.css': 'empty', '.scss': 'empty', '.svg': 'empty' },
        // A bundled CommonJS dependency may call require('fs') & co
        banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    });
    } catch (e) {
        const first = e?.errors?.[0];
        const detail = first ? `${first.text}${first.location ? ` (${basename(first.location.file)}:${first.location.line})` : ''}` : (e?.message ?? e);
        throw new ManifestError(`${pkg}: cannot bundle ${COMMANDS}: ${detail}`.split('\n')[0]);
    }
    let mod;
    try {
        mod = await import(pathToFileURL(bundle).href);
    } catch (e) {
        const cls = constructorOf(e, bundle, dir);
        const who = cls ?? 'a processor (its class could not be determined)';
        throw new ManifestError(`${pkg}: ${who} cannot be constructed outside a browser: ${e?.message ?? e}`);
    }
    if (!Array.isArray(mod.processors)) throw new ManifestError(`${pkg}: ${COMMANDS} must export \`processors\` as an array`);
    return mod.processors;
}

async function render(dir) {
    const pkg = packageName(dir);
    const work = mkdtempSync(join(tmpdir(), 'build-command-manifest-'));
    try {
        const processors = await loadProcessors(dir, pkg, work);
        const manifest = toManifests(processors, pkg);
        const shown = relative(root, dir);
        const cmd = `node tools/build-command-manifest.mjs ${shown.startsWith('..') ? dir : shown}`;
        const source = [
            '// Generated from ./commands.ts. Do not edit this file.',
            `// Regenerate it with: ${cmd}`,
            "import { CliLazyCommandManifest } from '@qodalis/cli-core';",
            '',
            `export const manifest: CliLazyCommandManifest[] = ${JSON.stringify(manifest, null, 4)};`,
            '',
        ].join('\n');
        // The repo's formatting (.editorconfig) applies to every package, also one outside the repo (a test fixture)
        const styleFile = join(root, 'packages', 'commands.manifest.ts');
        const options = (await prettier.resolveConfig(styleFile, { editorconfig: true })) ?? {};
        return prettier.format(source, { ...options, filepath: styleFile });
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
}

const shownPath = (f) => (relative(root, f).startsWith('..') ? f : relative(root, f));
const dirs = explicit.length ? explicit.map((d) => resolve(d)) : packageDirs();
if (!dirs.length) {
    console.log('No package has src/lib/commands.ts: no command manifests to ' + (check ? 'check.' : 'generate.'));
    process.exit(0);
}

const stale = [];
try {
    for (const dir of dirs) {
        if (!existsSync(join(dir, COMMANDS)) && existsSync(join(dir, MANIFEST))) {
            throw new ManifestError(
                `${packageName(dir)}: ${shownPath(join(dir, MANIFEST))} was left behind: its ${COMMANDS} does not exist. Delete the manifest or restore ${COMMANDS}`,
            );
        }
        if (!existsSync(join(dir, COMMANDS))) throw new ManifestError(`${packageName(dir)}: ${join(dir, COMMANDS)} does not exist`);
        const out = await render(dir);
        const file = join(dir, MANIFEST);
        const current = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
        if (check) {
            if (current !== out) stale.push(shownPath(file));
        } else if (current !== out) {
            writeFileSync(file, out);
            console.log(`wrote ${shownPath(file)}`);
        } else {
            console.log(`${shownPath(file)} is up to date`);
        }
    }
} catch (e) {
    if (!(e instanceof ManifestError)) throw e;
    console.error(e.message);
    process.exit(1);
}

if (check) {
    if (stale.length) {
        const staleDirs = stale.map((f) => shownPath(dirname(dirname(dirname(f)))));
        console.error(`Command manifests out of date:\n${stale.map((f) => '  ' + f).join('\n')}\nRun: node tools/build-command-manifest.mjs ${staleDirs.join(' ')}`);
        process.exit(1);
    }
    console.log(`${dirs.length} command manifest${dirs.length === 1 ? ' is' : 's are'} up to date.`);
}
