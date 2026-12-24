import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderReferenceJson } from '../src/reference';

// The tests run with the package folder as the working directory (scripts/test.mjs).
const file = join(process.cwd(), '../../apps/docs/src/assets/qd/command-reference.json');

test('the docs reference (apps/docs/src/assets/qd/command-reference.json) matches the command table', () => {
    const hint = 'The docs command reference is out of date with the command table. Run: pnpm run qd:reference';
    assert.ok(existsSync(file), `${file} is missing. ${hint}`);
    const { version: _version, ...reference } = renderReferenceJson('qd') as Record<string, unknown>;
    const expected = `${JSON.stringify(reference, null, 2)}\n`;
    assert.equal(readFileSync(file, 'utf8'), expected, hint);
});
