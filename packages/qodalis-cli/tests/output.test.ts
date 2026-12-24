import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { SpawnResult } from '../src/deps';
import { samplePlugin } from './helpers/fake-store';
import { withStore } from './helpers/with-store';

const SECRET = 'qcli_pat_supersecretvalue';
const spawn = async (_c: string, args: string[]): Promise<SpawnResult> => ({ code: 0, stdout: args[0] === '--version' ? '10.0.0' : args[0] === 'pack' ? '[{"files":[{"path":"package.json"}]}]' : 'npmuser', stderr: '' });

test('--json prints exactly one JSON document and nothing on stderr; no token appears anywhere, also with --verbose', async () => {
    await withStore({}, async (env) => {
        const { run, store, h } = env;
        store.addAccount(SECRET, { name: 'ada', claims: [{ ownerKey: '@ada', package: '@ada/cli-kanban', version: '1.0.0', claimedAt: '2026-12-01T00:00:00Z' }] });
        env.signIn({ name: 'ada', claims: [{ ownerKey: '@ada', package: '@ada/cli-kanban', version: '1.0.0', claimedAt: '2026-12-01T00:00:00Z' }] }, SECRET);
        store.npm.set('@ada/cli-kanban', { version: '1.0.0', publisher: store.accounts.get(SECRET)!.claimCode });
        store.plugins.push(samplePlugin('@ada/cli-kanban'));
        store.myPlugins.push({ name: '@ada/cli-kanban', kind: 'web', status: 'listed', latestVersion: { version: '1.0.0', status: 'listed' }, versions: 1 });
        fs.mkdirSync(path.join(h.cwd, 'umd'));
        fs.writeFileSync(path.join(h.cwd, 'umd/i.js'), '');
        fs.writeFileSync(path.join(h.cwd, 'package.json'), JSON.stringify({ name: '@ada/cli-kanban', version: '1.0.0', description: 'd', keywords: ['qodalis-cli-plugin'], unpkg: 'umd/i.js', files: ['umd'], peerDependencies: { '@qodalis/cli-core': '^2' } }));

        const commands: string[][] = [
            ['search', 'kanban'],
            ['view', '@ada/cli-kanban'],
            ['ls'],
            ['whoami'],
            ['owner', 'claim', '@ada/cli-kanban'],
            ['owner', 'claim', '@bob/x'],
            ['owner', 'claim'],
            ['owner', 'code'],
            ['owner', 'ls'],
            ['token', 'create', '--name', 'ci'],
            ['token', 'ls'],
            ['token', 'revoke', '1'],
            ['publish', '--dry-run'],
            ['publish', '--skip-npm'],
            ['publish'],
            ['doctor'],
            ['login', '--token', SECRET],
            ['logout'],
            ['ci', 'github'],
        ];
        for (const argv of commands) {
            for (const extra of [[], ['--verbose']]) {
                if (argv[0] === 'ci') fs.rmSync(path.join(h.cwd, '.github'), { recursive: true, force: true });
                if (argv[0] === 'logout') env.signIn({ name: 'ada' }, SECRET);
                const result = await run([...argv, '--json', ...extra], { spawn });
                const label = `${argv.join(' ')} ${extra.join(' ')}`;
                assert.ok(!result.out.includes(SECRET) && !result.err.includes(SECRET), `${label}: no secret in output`);
                assert.doesNotThrow(() => JSON.parse(result.out), `${label}: stdout is one JSON document: ${result.out.slice(0, 200)}`);
                if (!extra.length) assert.equal(result.err, '', `${label}: nothing on stderr`);
                else assert.doesNotMatch(result.out, /debug/, `${label}: debug lines stay off stdout`);
            }
        }
    });
});

test('human output never contains the token either, not even for login --token --verbose and config ls', async () => {
    await withStore({}, async ({ run, store }) => {
        store.addAccount(SECRET, { name: 'ada' });
        for (const argv of [['login', '--token', SECRET, '--verbose'], ['whoami', '--verbose'], ['config', 'ls'], ['doctor', '--verbose']]) {
            const result = await run(argv, { spawn });
            assert.ok(!result.out.includes(SECRET) && !result.err.includes(SECRET), argv.join(' '));
        }
    });
});
