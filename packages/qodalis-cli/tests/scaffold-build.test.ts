import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { withHarness } from './helpers';
import { defaultSpawn } from '../src/deps';

// Builds one generated project of each kind for real (npm install, build, test). It needs the registry and a few
// hundred MB, so it runs only with QD_TEST_BUILD=1 and skips otherwise; the syntax and manifest checks of
// scaffold-console / scaffold-server / init-kinds run always. Python and .NET are built when python3 / dotnet exist.
const enabled = process.env.QD_TEST_BUILD === '1';

function run(command: string, args: string[], cwd: string, env: Record<string, string> = {}): void {
    const r = spawnSync(command, args, { cwd, encoding: 'utf-8', env: { ...process.env, ...env }, timeout: 600_000 });
    assert.equal(r.status, 0, `${command} ${args.join(' ')} failed in ${cwd}:\n${r.stdout}\n${r.stderr}`.slice(0, 4000));
}

const has = (command: string, args: string[]): boolean => spawnSync(command, args, { encoding: 'utf-8' }).status === 0;

for (const kind of ['console', 'server'] as const) {
    test(`a generated ${kind} project installs, builds and tests`, { skip: enabled ? false : 'set QD_TEST_BUILD=1 to build generated projects (network)' }, async () => {
        await withHarness({}, async (h) => {
            const platforms = kind === 'server' ? ['--platform', 'python,dotnet'] : [];
            const r = await h.exec(['init', 'built', '--kind', kind, '--scope', 'acme', '--no-install', ...platforms]);
            assert.equal(r.code, 0, r.err);
            const dir = path.join(h.cwd, kind === 'console' ? 'qodalis-console-built' : 'qodalis-server-plugin-built');
            run('npm', ['install', '--no-audit', '--no-fund'], dir);
            run('npm', ['run', 'build'], dir);
            run('npm', ['test'], dir);
            const out = kind === 'console' ? 'dist/extension.js' : 'dist/plugin.js';
            assert.ok(fs.existsSync(path.join(dir, out)), out);
            if (kind === 'server') {
                if (has('python3', ['--version'])) run('python3', ['-m', 'compileall', '-q', path.join(dir, 'python')], dir);
                if (has('dotnet', ['--version'])) run('dotnet', ['build', '-nologo', '-v', 'q'], path.join(dir, 'dotnet'), { DOTNET_ROLL_FORWARD: 'Major', DOTNET_CLI_TELEMETRY_OPTOUT: '1' });
            }
            fs.rmSync(path.join(dir, 'node_modules'), { recursive: true, force: true });
            assert.ok(os.tmpdir());
        });
    });
}

// The install `init` itself runs (its own package manager choice and `installDependencies`), with the real spawn: it
// must install cleanly with whatever pnpm is on this machine (pnpm 11+ refuses ignored build scripts), and init exits 0.
for (const kind of ['console', 'server', 'web'] as const) {
    test(`init installs a ${kind} project itself (no --no-install) and its build works`, { skip: enabled ? false : 'set QD_TEST_BUILD=1 to build generated projects (network)' }, async () => {
        await withHarness({}, async (h) => {
            const r = await h.exec(['init', 'selfinstall', '--kind', kind, '--scope', 'acme', '--json'], { spawn: defaultSpawn });
            assert.equal(r.code, 0, r.err);
            const data = JSON.parse(r.out);
            assert.equal(data.installed, true, `the install must succeed: ${r.err}`);
            assert.ok(fs.existsSync(path.join(data.dir, 'node_modules')));
            const pnpm = has('pnpm', ['--version']);
            if (pnpm) run('pnpm', ['build'], data.dir);
            else run('npm', ['run', 'build'], data.dir);
            fs.rmSync(path.join(data.dir, 'node_modules'), { recursive: true, force: true });
        });
    });
}
