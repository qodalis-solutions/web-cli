import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { commandTable } from '../src/command-table';
import type { CommandSpec } from '../src/command';

const MODULE = path.resolve(__dirname, '../../../apps/docs/src/app/pages/docs/pages/qd/qd.module.ts');

function walk(specs: CommandSpec[], out: CommandSpec[] = []): CommandSpec[] {
    for (const spec of specs) {
        out.push(spec);
        if (spec.subcommands) walk(spec.subcommands, out);
    }
    return out;
}

test('every command docs link is a real page of the docs site (no redirects)', () => {
    const source = fs.readFileSync(MODULE, 'utf8');
    assert.ok(!/redirectTo/.test(source), 'qd.module.ts must not redirect: GitHub Pages serves redirect targets as 404');
    const pages = new Set(['qd']);
    for (const match of source.matchAll(/path: '([a-z-]+)', component/g)) pages.add(`qd/${match[1]}`);
    for (const spec of walk(commandTable)) {
        if (!spec.docs) continue;
        assert.ok(pages.has(spec.docs), `${spec.name}: docs "${spec.docs}" is not a page in qd.module.ts (${[...pages].join(', ')})`);
    }
});
