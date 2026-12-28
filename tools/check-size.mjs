#!/usr/bin/env node
/**
 * Bundle size check. Each entry of size-budget.json is bundled with esbuild (minified, ESM, code splitting) and the
 * gzip size of the entry chunk plus every chunk it imports statically is measured; dynamic imports are left out.
 *
 *   node tools/check-size.mjs [--report] [--config <file>] [--why <entry>]
 *
 * --why <entry> prints the 15 largest inputs (by minified bytes in the eagerly loaded output) of that entry.
 *
 * Exit code 1 when a size is over a non-null budget, unless --report. In GitHub Actions the table is also appended
 * to $GITHUB_STEP_SUMMARY.
 */
import { build } from 'esbuild';
import { gzipSync } from 'node:zlib';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** `@qodalis/*` packages resolve to their sources, as the workspace builds them from there. */
const alias = {
    '@qodalis/cli-core': join(root, 'packages/core/src/public-api.ts'),
    '@qodalis/cli': join(root, 'packages/cli/src/public-api.ts'),
    '@qodalis/cli-panel': join(root, 'packages/panel/src/public-api.ts'),
    // The presets and the command packages they list: `core-full` bundles them from their sources, not from dist
    '@qodalis/cli-preset-standard': join(root, 'packages/preset-standard/src/public-api.ts'),
    '@qodalis/cli-preset-full': join(root, 'packages/preset-full/src/public-api.ts'),
    ...Object.fromEntries(
        ['nano', 'htop', 'text', 'datetime', 'convert', 'browser', 'system', 'debug', 'server'].map((name) => [
            `@qodalis/cli-${name}`,
            join(root, `packages/plugins/${name}/src/public-api.ts`),
        ]),
    ),
    '@qodalis/react-cli': join(root, 'packages/react-cli/src/index.tsx'),
    '@qodalis/vue-cli': join(root, 'packages/vue-cli/src/index.ts'),
    // The built Angular package: ng-packagr compiles the components, esbuild cannot (run `nx build angular-cli` first)
    '@qodalis/angular-cli': join(process.env.CHECK_SIZE_DIST ?? join(root, 'dist'), 'angular-cli/fesm2022/qodalis-angular-cli.mjs'),
};

/** Aliases that point at build output, with the command that makes it. */
const builtAliases = { '@qodalis/angular-cli': 'pnpm exec nx build angular-cli' };

/** Fails with one clear line when an entry imports a package whose build output (dist/) is missing. */
function assertBuilt(entry) {
    let source;
    try {
        source = readFileSync(resolve(root, entry.entry), 'utf8');
    } catch {
        return; // esbuild reports an unreadable entry itself
    }
    const active = aliasWithout(entry);
    for (const [name, command] of Object.entries(builtAliases)) {
        if (active[name] && source.includes(`'${name}'`) && !existsSync(active[name])) {
            throw new Error(`check-size: "${entry.name}" needs ${relative(root, active[name]).replace(/^(\.\.\/)+.*?(?=angular-cli\/)/, 'dist/')}, which is missing: run \`${command}\` first`);
        }
    }
}

function externals(patterns) {
    return patterns.flatMap((p) => (p.endsWith('/*') ? [p, p.slice(0, -2)] : [p]));
}

/** `alias` minus the packages an entry declares external (`name` or a `prefix/*` pattern); other wildcards are refused. */
function aliasWithout(entry) {
    const patterns = entry.external ?? [];
    for (const p of patterns) {
        if (p.includes('*') && !(p.endsWith('/*') && !p.slice(0, -2).includes('*'))) {
            throw new Error(`check-size: the external pattern "${p}" of "${entry.name}" is not supported (only "name" and "scope/*")`);
        }
    }
    const isExternal = (name) =>
        patterns.some((p) => (p.endsWith('/*') ? name === p.slice(0, -2) || name.startsWith(p.slice(0, -1)) : name === p));
    return Object.fromEntries(Object.entries(alias).filter(([name]) => !isExternal(name)));
}

/**
 * ng-packagr's flat output keeps each Angular definition in a `static { this.ɵcmp = ... }` block and calls `ɵɵngDeclareClassMetadata`
 * at the top level, which esbuild must keep (side effects), so every component of the file would stay in the bundle.
 * Angular's own build drops the metadata and wraps such classes in a pure IIFE before bundling; this plugin does the same for entries with `"angularOptimize": true`, so the
 * number is what an Angular application keeps of the entry.
 */
const angularOptimize = {
    name: 'angular-optimize',
    setup(b) {
        b.onLoad({ filter: /fesm2022[\\/][^\\/]+\.mjs$/ }, (args) => {
            const source = readFileSync(args.path, 'utf8');
            const contents = source
                // dev-only class metadata: a top-level call that would keep its class
                .replace(/^i0\.\u0275\u0275ngDeclareClassMetadata\(\{\n[\s\S]*?^\}\);\n/gm, '')
                .replace(/^var (\w+) = class \1(?: extends [^{\n]+)? \{\n[\s\S]*?^\};\n/gm, (cls, name) =>
                    cls.includes('static {') ? `var ${name} = /*@__PURE__*/ (() => {\n${cls}return ${name};\n})();\n` : cls,
                );
            return { contents, loader: 'js' };
        });
    },
};

/** The gzip size of the entry output and everything it imports with a static `import`. */
async function measure(entry) {
    assertBuilt(entry);
    const outdir = mkdtempSync(join(tmpdir(), 'check-size-'));
    try {
        const result = await build({
            entryPoints: [resolve(root, entry.entry)],
            bundle: true,
            minify: true,
            format: 'esm',
            splitting: true,
            outdir,
            write: true,
            metafile: true,
            logLevel: 'error',
            plugins: entry.angularOptimize ? [angularOptimize] : [],
            // An external package stays an import: aliasing it to its sources would bundle it after all
            alias: aliasWithout(entry),
            jsx: 'automatic',
            external: externals(entry.external ?? []),
            loader: { '.wasm': 'empty' },
        });
        const outputs = result.metafile.outputs;
        // Code behind `import()` is an entry point of the metafile too: take the one that was asked for
        const wanted = realpathSync(resolve(root, entry.entry));
        const entryOutput = Object.entries(outputs).find(([, o]) => o.entryPoint && resolve(o.entryPoint) === wanted);
        const seen = new Set();
        const visit = (file) => {
            if (seen.has(file)) return;
            seen.add(file);
            for (const imp of outputs[file]?.imports ?? []) {
                if (imp.kind === 'import-statement' && outputs[imp.path]) visit(imp.path);
            }
        };
        if (!entryOutput) {
            throw new Error(`check-size: no output for the entry "${entry.name}" (${entry.entry})`);
        }
        visit(entryOutput[0]);
        let minified = 0;
        let gzip = 0;
        for (const file of seen) {
            const bytes = readFileSync(resolve(file));
            minified += bytes.length;
            gzip += gzipSync(bytes).length;
        }
        // Largest inputs of the files that are loaded eagerly (bytes of the minified output they produce)
        const inputs = new Map();
        for (const file of seen) {
            for (const [input, info] of Object.entries(outputs[file].inputs ?? {})) {
                inputs.set(input, (inputs.get(input) ?? 0) + info.bytesInOutput);
            }
        }
        return { minified, gzip, inputs };
    } finally {
        rmSync(outdir, { recursive: true, force: true });
    }
}

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

async function main() {
    const args = process.argv.slice(2);
    const report = args.includes('--report');
    const configIndex = args.indexOf('--config');
    const configFile = configIndex >= 0 ? resolve(args[configIndex + 1]) : join(root, 'size-budget.json');
    const { entries } = JSON.parse(readFileSync(configFile, 'utf8'));

    const rows = [];
    let failed = false;
    const whyIndex = args.indexOf('--why');
    const why = whyIndex >= 0 ? args[whyIndex + 1] : null;
    for (const entry of entries) {
        const { minified, gzip, inputs } = await measure(entry);
        if (why === entry.name) {
            const top = [...inputs.entries()].sort((a, b) => b[1] - a[1]).slice(0, Number(process.env.WHY_TOP ?? 15));
            console.log(`Largest eager inputs of ${entry.name}:`);
            for (const [input, bytes] of top) console.log(`  ${String(bytes).padStart(7)}  ${input}`);
        }
        const over = entry.budgetGzip != null && gzip > entry.budgetGzip;
        failed ||= over;
        rows.push({ name: entry.name, gzip, minified, budget: entry.budgetGzip, over });
    }

    const lines = ['name  gzip(bytes)  gzip  minified  budget(bytes)'];
    for (const r of rows) {
        lines.push(
            `${r.name}  ${r.gzip}  ${kb(r.gzip)}  ${kb(r.minified)}  ${r.budget ?? '-'}${r.over ? '  OVER BUDGET' : ''}`,
        );
    }
    console.log(lines.join('\n'));

    if (process.env.GITHUB_STEP_SUMMARY) {
        const md = [
            '### Bundle sizes',
            '',
            '| Entry | Gzip | Minified | Budget |',
            '|---|---|---|---|',
            ...rows.map(
                (r) =>
                    `| ${r.name} | ${kb(r.gzip)} | ${kb(r.minified)} | ${r.budget == null ? '-' : kb(r.budget)}${r.over ? ' ❌' : ''} |`,
            ),
            '',
        ].join('\n');
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
    }

    if (failed && !report) {
        console.error('A bundle is over its budget.');
        process.exit(1);
    }
}

main().catch((error) => {
    console.error(error instanceof Error && error.message.startsWith('check-size:') ? error.message : error);
    process.exit(1);
});
