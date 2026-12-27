#!/usr/bin/env node
/**
 * Compares the answers the Node, Python and .NET servers wrote while running 2026-12-26-data-explorer-parity.json
 * (one file per server, each `{ "<database>/<request id>": { status, body } }`) and prints every difference.
 *
 *   node 2026-12-26-data-explorer-parity-diff.js [directory]
 *
 * The directory (default: $DX_PARITY_DIR, else the one next to this script's `parity/` copy) holds `node.json`,
 * `python.json` and `dotnet.json`. Node is the reference: a value of another server is printed against Node's.
 * A difference listed under `accepted` in the request list (`{ id, path, reason }`, `path` a prefix such as
 * `body.rows.0.3`) is printed as ACCEPTED with its reason and does not make the exit code non-zero.
 * No dependencies. Integers beyond 2^53 are compared by their digits.
 */
const fs = require('fs');
const path = require('path');

const dir = process.argv[2] || process.env.DX_PARITY_DIR || path.join(__dirname, 'parity');
const listFile = process.env.DX_PARITY_LIST || path.join(__dirname, '2026-12-26-data-explorer-parity.json');
const SERVERS = ['node', 'python', 'dotnet'];

/** Parses JSON keeping integer literals of 16 or more digits exact (as the string `#<digits>`). */
function parseExact(text) {
    let out = '';
    let i = 0;
    while (i < text.length) {
        const c = text[i];
        if (c === '"') {
            let j = i + 1;
            while (text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
            out += text.slice(i, j + 1);
            i = j + 1;
        } else if (/[-0-9]/.test(c)) {
            let j = i;
            while (j < text.length && /[-+0-9.eE]/.test(text[j])) j++;
            const token = text.slice(i, j);
            out += /^-?\d{16,}$/.test(token) ? JSON.stringify(`#${token}`) : token;
            i = j;
        } else {
            out += c;
            i++;
        }
    }
    return JSON.parse(out);
}

const accepted = fs.existsSync(listFile) ? JSON.parse(fs.readFileSync(listFile, 'utf8')).accepted || [] : [];
const isAccepted = (id, p) => accepted.find((a) => a.id === id && (p === a.path || p.startsWith(`${a.path}.`)));

function diff(a, b, p, out) {
    if (a === b) return;
    const typeA = Array.isArray(a) ? 'array' : a === null ? 'null' : typeof a;
    const typeB = Array.isArray(b) ? 'array' : b === null ? 'null' : typeof b;
    if (typeA !== typeB || (typeA !== 'array' && typeA !== 'object')) {
        out.push({ path: p, a, b });
        return;
    }
    if (typeA === 'array') {
        if (a.length !== b.length) out.push({ path: `${p}.length`, a: a.length, b: b.length });
        for (let i = 0; i < Math.min(a.length, b.length); i++) diff(a[i], b[i], `${p}.${i}`, out);
        return;
    }
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!(k in a)) out.push({ path: `${p}.${k}`, a: undefined, b: b[k] });
        else if (!(k in b)) out.push({ path: `${p}.${k}`, a: a[k], b: undefined });
        else diff(a[k], b[k], `${p}.${k}`, out);
    }
}

const show = (v) => (v === undefined ? '<absent>' : JSON.stringify(v)?.slice(0, 220));

const answers = {};
for (const server of SERVERS) {
    const file = path.join(dir, `${server}.json`);
    if (fs.existsSync(file)) answers[server] = parseExact(fs.readFileSync(file, 'utf8'));
    else console.log(`(no ${file})`);
}
const reference = answers.node;
if (!reference) {
    console.log('node.json is needed: it is the reference.');
    process.exit(2);
}

let open = 0;
let acceptedCount = 0;
let compared = 0;
for (const id of Object.keys(reference).sort()) {
    for (const server of SERVERS.filter((s) => s !== 'node' && answers[s])) {
        compared++;
        const other = answers[server][id];
        const differences = [];
        if (other === undefined) differences.push({ path: '(request)', a: 'answered', b: undefined });
        else diff(reference[id], other, '', differences);
        // The top level of an /execute answer mirrors its first result set (`body.results.0.x` is `body.x`): printed once
        const topLevel = new Set(differences.map((d) => d.path));
        for (const d of differences) {
            if (d.path.startsWith('.body.results.0.') && topLevel.has(d.path.replace('.body.results.0.', '.body.'))) continue;
            const p = d.path.replace(/^\./, '');
            const ok = isAccepted(id, p);
            if (ok) acceptedCount++;
            else open++;
            console.log(`${ok ? 'ACCEPTED' : 'DIFF    '} ${id} [${server}] ${p}\n    node:   ${show(d.a)}\n    ${server}: ${show(d.b)}${ok ? `\n    reason: ${ok.reason}` : ''}`);
        }
    }
}
for (const server of SERVERS.filter((s) => s !== 'node' && answers[s])) {
    for (const id of Object.keys(answers[server])) if (!(id in reference)) console.log(`EXTRA    ${id} [${server}] has no Node answer`);
}
console.log(`\n${compared} comparisons; ${open} differences, ${acceptedCount} accepted.`);
process.exit(open ? 1 : 0);
