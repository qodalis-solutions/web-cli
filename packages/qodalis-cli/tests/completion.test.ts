import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { commandTable, globalFlags } from '../src/command-table';
import { withHarness } from './helpers';

test('completion scripts are derived from the table: every command, sub-command and flag appears', async () => {
    await withHarness({}, async (h) => {
        for (const shell of ['bash', 'zsh', 'fish']) {
            const { code, out } = await h.exec(['completion', shell]);
            assert.equal(code, 0, shell);
            for (const command of commandTable) {
                assert.ok(out.includes(command.name), `${shell}: ${command.name}`);
                for (const alias of command.aliases ?? []) assert.ok(out.includes(alias), `${shell}: ${alias}`);
                for (const sub of command.subcommands ?? []) assert.ok(out.includes(sub.name), `${shell}: ${command.name} ${sub.name}`);
                for (const flag of command.flags) assert.ok(out.includes(shell === 'fish' ? flag.name : `--${flag.name}`), `${shell}: --${flag.name}`);
            }
            for (const flag of globalFlags) assert.ok(out.includes(shell === 'fish' ? flag.name : `--${flag.name}`), `${shell}: global --${flag.name}`);
        }
    });
});

test('completion scripts have the shell-specific registration', async () => {
    await withHarness({}, async (h) => {
        assert.match((await h.exec(['completion', 'bash'])).out, /complete -F _qd_completion qd qodalis/);
        assert.match((await h.exec(['completion', 'zsh'])).out, /^#compdef qd qodalis/);
        assert.match((await h.exec(['completion', 'zsh'])).out, /compdef _qd qd qodalis/);
        assert.match((await h.exec(['completion', 'fish'])).out, /complete -c qd -n '__fish_use_subcommand' -a init/);
        assert.match((await h.exec(['completion', 'fish'])).out, /complete -c qodalis /);
    });
});

test('completion without a shell prints install hints for $SHELL; unknown shell is EUSAGE', async () => {
    await withHarness({ env: { SHELL: '/bin/zsh' } }, async (h) => {
        const r = await h.exec(['completion']);
        assert.match(r.out, /source <\(qd completion zsh\)/);
        assert.doesNotMatch(r.out, /bash/);
    });
    await withHarness({ env: {} }, async (h) => {
        const r = await h.exec(['completion']);
        for (const shell of ['bash', 'zsh', 'fish']) assert.match(r.out, new RegExp(`qd completion ${shell}`));
        const bad = await h.exec(['completion', 'powershell']);
        assert.equal(bad.code, 2);
        assert.match(bad.err, /EUSAGE/);
    });
});

test('generated bash script is syntactically valid', async () => {
    const { spawnSync } = await import('child_process');
    await withHarness({}, async (h) => {
        const { out } = await h.exec(['completion', 'bash']);
        const result = spawnSync('bash', ['-n'], { input: out, encoding: 'utf-8' });
        if (result.error) return; // no bash on this machine
        assert.equal(result.status, 0, result.stderr);
    });
});
