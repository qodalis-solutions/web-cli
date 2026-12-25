/**
 * The docs examples are the canonical files: a docs page shows a flow or job only through
 * <docs-flow-example file="..."> (the file must exist in docs/superpowers/specs/flows-examples), and no <pre> of a
 * docs page holds YAML of a flow or a job of its own.
 *
 *   node --test tools/check-docs-flows-examples.test.js
 */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const examples = path.join(root, "docs/superpowers/specs/flows-examples");
const pages = path.join(root, "apps/docs/src/app/pages/docs");

function* templates(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) yield* templates(full);
        else if (entry.name.endsWith(".html")) yield full;
    }
}

const decode = (s) => s.replace(/&#123;/g, "{").replace(/&#125;/g, "}").replace(/&#64;/g, "@").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** A block that looks like the YAML of a flow (trigger and steps) or of a job (kind or `jobs:` with a trigger). */
const LOOKS_LIKE_DEFINITION = (text) => (/^trigger:/m.test(text) && /^steps:/m.test(text)) || (/^name:/m.test(text) && /^kind:/m.test(text)) || /^jobs:\s*$/m.test(text);

test("the docs examples are the canonical files", () => {
    const known = new Set(fs.readdirSync(examples).filter((f) => f.endsWith(".yaml")));
    const problems = [];
    for (const file of templates(pages)) {
        const src = fs.readFileSync(file, "utf8");
        const rel = path.relative(root, file);
        for (const m of src.matchAll(/<docs-flow-example\b[^>]*\bfile="([^"]+)"/g)) {
            if (!known.has(m[1])) problems.push(`${rel}: unknown example file ${m[1]}`);
        }
        for (const m of src.matchAll(/<pre[^>]*>(?:\s*<code[^>]*>)?([\s\S]*?)<\/(?:code|pre)>/g)) {
            const text = decode(m[1]);
            if (LOOKS_LIKE_DEFINITION(text)) problems.push(`${rel}:${src.slice(0, m.index).split("\n").length}: YAML of a flow or job that is not a canonical file: use <docs-flow-example file="...">`);
        }
    }
    assert.deepStrictEqual(problems, []);
});

test("every canonical example is shown by a page or named in one", () => {
    const text = [...templates(pages)].map((f) => fs.readFileSync(f, "utf8")).join("\n");
    const missing = fs.readdirSync(examples).filter((f) => f.endsWith(".yaml") && !text.includes(f));
    assert.deepStrictEqual(missing, []);
});
