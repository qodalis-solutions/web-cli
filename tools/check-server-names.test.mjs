import test from 'node:test';
import assert from 'node:assert/strict';
import { findViolations, parseAllow } from './check-server-names.mjs';

const check = (text, allowText = '') => findViolations(['a.md'], () => text, parseAllow(allowText)).map((v) => v.name);

test('finds the old server names', () => {
    assert.deepEqual(check('GET /api/qcli/versions'), ['/qcli in a path']);
    assert.deepEqual(check('token qcli_pat_x'), ['qcli_pat_']);
    assert.deepEqual(check('QCLI_URL=x'), ['QCLI_']);
    assert.deepEqual(check('npm i @qodalis/cli-server-node'), ['@qodalis/cli-server-node']);
    assert.deepEqual(check('using Qodalis.Cli.Services;'), ['Qodalis.Cli']);
    assert.deepEqual(check('import qodalis_cli'), ['qodalis_cli']);
});

test('finds renamed names inside identifiers and helpers', () => {
    assert.equal(check('modelBuilder.ApplyQcliTasks()').length, 1);
    assert.equal(check('X-Qcli-Secrets-Count').length, 1);
    assert.equal(check('qcli_identity_state').length, 1);
    assert.equal(check('application/vnd.qcli+json').length >= 1, true);
    assert.equal(check('cliSendCached(req, res)').length, 1);
    assert.equal(check('from x import cli_send_cached').length, 1);
    assert.equal(check('CliAdminBuilder()').length, 1);
    assert.equal(check('CLI_SECRET_NAME_PATTERN').length, 1);
    assert.deepEqual(check('cliPermissionMatches(a, b) // the web CLI core keeps its own'), []);
});

test('keeps the names of the web CLI product', () => {
    for (const line of [
        "import { serverModule } from '@qodalis/cli-server';",
        "import x from '@qodalis/cli-server/internals';",
        "'@qodalis/cli-server-logs' '@qodalis/cli-server-jobs'",
        "localStorage.getItem('qcli-linked-servers') 'qcli-secret-key' 'qcli-terminal-theme' 'qcli:boot:start'",
        'qodalis_cli_wasm_bg.wasm',
        "'cli.pkg.help.install_qodalis_cli_guid'",
        'packages/plugins/server/src/lib/cli-server-manager.ts',
    ]) {
        assert.deepEqual(check(line), [], line);
    }
});

test('the allow file lets a line or a whole file through, and needs a reason', () => {
    assert.deepEqual(check('GET /api/qcli/versions', 'a.md | /api/qcli/versions | probe'), []);
    assert.deepEqual(check('GET /api/qcli/other', 'a.md | /api/qcli/versions | probe'), ['/qcli in a path']);
    assert.deepEqual(check('QCLI_X', 'a.md | * | history'), []);
    assert.throws(() => parseAllow('a.md | *'));
});
