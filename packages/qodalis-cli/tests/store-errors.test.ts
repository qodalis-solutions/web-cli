import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { StoreFailure, mapStoreFailure } from '../src/store/client';

const base: StoreFailure = { status: 500, tokenSent: false, registry: 'https://plugins.qodalis.com', prog: 'qd' };

const table: { name: string; failure: Partial<StoreFailure>; code: string; message?: RegExp; hint?: RegExp; exit?: number }[] = [
    { name: '401 without a token', failure: { status: 401, code: 'unauthorized', message: 'unauthorized' }, code: 'ENEEDAUTH', message: /^not signed in$/, hint: /qd login/ },
    { name: '401 with a token', failure: { status: 401, tokenSent: true }, code: 'ENEEDAUTH', message: /rejected.*expired, revoked or account disabled/, hint: /qd login/ },
    {
        name: '403 not_owner uses the server text and our program name',
        failure: { status: 403, code: 'not_owner', message: 'claim @acme first: qd owner claim @acme/cli-kanban' },
        code: 'EOWNER',
        message: /^claim @acme first: qd owner claim @acme\/cli-kanban$/,
        hint: /qd owner claim.*qd publish/,
    },
    { name: '403 reserved', failure: { status: 403, code: 'reserved', message: 'this name is reserved' }, code: 'EOWNER', message: /reserved/ },
    { name: '403 forbidden', failure: { status: 403, code: 'forbidden', message: 'forbidden: missing permission marketplace:publish' }, code: 'EFORBIDDEN', message: /marketplace:publish/ },
    { name: '403 session_required', failure: { status: 403, code: 'session_required' }, code: 'EFORBIDDEN', message: /browser sign-in/, hint: /\/account/ },
    { name: '404 plugin_not_found', failure: { status: 404, code: 'plugin_not_found', message: 'plugin not found' }, code: 'ENOTFOUND', message: /plugin not found/, hint: /qd search/ },
    { name: '404 package_not_found', failure: { status: 404, code: 'package_not_found', message: 'package not found on npm' }, code: 'ENOTFOUND', hint: /publish it first/ },
    { name: '404 without a code (public routes)', failure: { status: 404, message: 'plugin not found' }, code: 'ENOTFOUND' },
    { name: '409 claim_code_missing', failure: { status: 409, code: 'claim_code_missing', message: 'add qodalis.publisher' }, code: 'ECLAIM', message: /add qodalis\.publisher/, hint: /qd owner code.*publish a new version/ },
    { name: '409 claim_code_mismatch', failure: { status: 409, code: 'claim_code_mismatch', message: 'other code' }, code: 'ECLAIM', message: /other code/, hint: /qd owner code/ },
    { name: '409 claimed_by_another', failure: { status: 409, code: 'claimed_by_another', message: 'taken' }, code: 'ECLAIM', message: /taken/, hint: /one account/ },
    { name: '409 claimed_by_another without text', failure: { status: 409, code: 'claimed_by_another' }, code: 'ECLAIM', message: /another account already claimed/ },
    { name: '409 name_taken is a plain remote error', failure: { status: 409, code: 'name_taken', message: 'name taken' }, code: 'EREMOTE', message: /409.*name taken/ },
    { name: '429 with Retry-After', failure: { status: 429, code: 'rate_limited', retryAfter: 90 }, code: 'ERATE', message: /90 s/ },
    { name: '429 without Retry-After', failure: { status: 429 }, code: 'ERATE', message: /later/ },
    { name: '502 registry_unavailable', failure: { status: 502, code: 'registry_unavailable' }, code: 'ENETWORK', message: /could not reach npm/ },
    { name: '400 is a usage error with the server text', failure: { status: 400, code: 'invalid_package', message: 'invalid npm package name' }, code: 'EUSAGE', message: /invalid npm package name/, exit: 2 },
    { name: '500', failure: { status: 500, code: 'internal_error', message: 'internal server error' }, code: 'EREMOTE', message: /500.*internal server error/ },
    { name: '503 without a body', failure: { status: 503 }, code: 'EREMOTE', message: /503/ },
];

for (const row of table) {
    test(`store failure mapping: ${row.name}`, () => {
        const error = mapStoreFailure({ ...base, ...row.failure });
        assert.equal(error.code, row.code);
        if (row.message) assert.match(error.message, row.message);
        if (row.hint) assert.match(error.hint ?? '', row.hint);
        assert.equal(error.exitCode, row.exit ?? 1);
    });
}

test('the program name the person typed replaces "qd" in the server text and the hints', () => {
    const error = mapStoreFailure({ ...base, prog: 'qodalis', status: 403, code: 'not_owner', message: 'claim @acme first: qd owner claim @acme/x' });
    assert.equal(error.message, 'claim @acme first: qodalis owner claim @acme/x');
    assert.match(error.hint ?? '', /qodalis owner claim/);
});
