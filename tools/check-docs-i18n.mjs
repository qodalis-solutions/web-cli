#!/usr/bin/env node
/**
 * Checks the translations of the docs site (apps/docs):
 *  - every src/assets/i18n/<lang>.json has exactly the keys of en.json and no empty value;
 *  - every key the templates and the TypeScript use (a string literal that looks like `nav.docs`,
 *    `docs.flows.overview.title`, ...) exists in en.json.
 * Keys of en.json that nothing uses are listed as a warning.
 *
 *   node tools/check-docs-i18n.mjs
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const docs = join(root, 'apps/docs');
const i18nDir = join(docs, 'src/assets/i18n');
const srcDir = join(docs, 'src');

/** Keys built at run time. Each entry is a prefix: every en.json key that starts with it counts as used. */
const DYNAMIC_PREFIXES = [
    ['nav.theme.', 'app.component.ts: `nav.theme.${mode}`'],
    ['docs.built-in-commands.preset-', 'built-in-commands.component.html: "…preset-" + cat.preset'],
    ['docs.built-in-commands.k-', 'built-in-commands.component.html: "docs.built-in-commands." + shortcut.action (k-*)'],
];

const errors = [];
const load = (file) => JSON.parse(readFileSync(file, 'utf8'));

const langs = readdirSync(i18nDir).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort();
const en = load(join(i18nDir, 'en.json'));
const enKeys = new Set(Object.keys(en));
// The namespaces are the first segments of the keys of en.json.
const NAMESPACES = [...new Set([...enKeys].map((k) => k.split('.')[0]))].sort();

for (const lang of langs) {
    if (lang === 'en') continue;
    const data = load(join(i18nDir, `${lang}.json`));
    const keys = new Set(Object.keys(data));
    const missing = [...enKeys].filter((k) => !keys.has(k));
    const extra = [...keys].filter((k) => !enKeys.has(k));
    if (missing.length) errors.push(`${lang}.json is missing ${missing.length} key(s): ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? ', ...' : ''}`);
    if (extra.length) errors.push(`${lang}.json has ${extra.length} key(s) that en.json lacks: ${extra.slice(0, 8).join(', ')}${extra.length > 8 ? ', ...' : ''}`);
    for (const [k, v] of Object.entries(data)) {
        if (typeof v !== 'string' || v.trim() === '') errors.push(`${lang}.json: the value of ${k} is empty`);
    }
}
for (const [k, v] of Object.entries(en)) {
    if (typeof v !== 'string' || v.trim() === '') errors.push(`en.json: the value of ${k} is empty`);
}

function* walk(dir) {
    for (const name of readdirSync(dir)) {
        const file = join(dir, name);
        if (statSync(file).isDirectory()) {
            if (name !== 'assets') yield* walk(file);
        } else if (/\.(html|ts)$/.test(name) && !/\.(generated|spec)\.ts$/.test(name)) {
            yield file;
        }
    }
}

// A key ends in a letter or digit: a literal like "docs.built-in-commands.preset-" is the start of a key built at run time.
const literal = new RegExp(`(['"\`])((?:${NAMESPACES.join('|')})\\.[A-Za-z0-9_-]*[A-Za-z0-9](?:\\.[A-Za-z0-9_-]*[A-Za-z0-9])*)\\1`, 'g');
const used = new Map();
for (const file of walk(srcDir)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(literal)) {
        // `[attr.lang]="lang.code"`: a whole attribute value is an expression (`lang.code`), not a string literal.
        if (file.endsWith('.html') && m[1] === '"' && text[m.index - 1] === '=') continue;
        if (!used.has(m[2])) used.set(m[2], relative(root, file));
    }
}
for (const [prefix, where] of DYNAMIC_PREFIXES) {
    const family = [...enKeys].filter((k) => k.startsWith(prefix));
    if (!family.length) errors.push(`${where}: no key of en.json starts with '${prefix}'`);
    for (const k of family) if (!used.has(k)) used.set(k, where);
}

for (const [key, file] of used) {
    if (!enKeys.has(key)) errors.push(`${file}: the key '${key}' is not in en.json`);
}
const unused = [...enKeys].filter((k) => !used.has(k));
if (unused.length) console.warn(`check-docs-i18n: ${unused.length} key(s) of en.json are not used: ${unused.slice(0, 12).join(', ')}${unused.length > 12 ? ', ...' : ''}`);

if (errors.length) {
    console.error(`check-docs-i18n failed:\n  ${errors.join('\n  ')}`);
    process.exit(1);
}
console.log(`check-docs-i18n: ${langs.length} languages, ${enKeys.size} keys, ${used.size} used in the sources: ok`);
