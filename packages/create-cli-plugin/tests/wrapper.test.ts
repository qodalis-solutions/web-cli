import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { NOTICE, main } from '../src/main';
import { LIBRARY_VERSION } from '../src/lib/version';
import { run } from '../../qodalis-cli/src/main';

function capture() {
    const err: string[] = [];
    const out: string[] = [];
    return { err, out, stderr: (t: string) => void err.push(t), stdout: (t: string) => void out.push(t) };
}

test('forwards the arguments to init and prints the notice once', async () => {
    const calls: string[][] = [];
    const c = capture();
    const code = await main(['--name', 'demo', '-d', 'x', '-p', 'Demo'], async (argv) => (calls.push(argv), 0), c.stderr, c.stdout);
    assert.equal(code, 0);
    assert.deepEqual(calls, [['init', '--name', 'demo', '-d', 'x', '-p', 'Demo']]);
    assert.deepEqual(c.err, [`${NOTICE}\n`]);
    assert.equal(c.out.length, 0);
});

test('propagates the exit code of init', async () => {
    const c = capture();
    assert.equal(await main(['--name', 'x'], async () => 7, c.stderr, c.stdout), 7);
});

test('-V, -v and --version print the wrapper version without running init', async () => {
    for (const flag of ['-V', '-v', '--version']) {
        const c = capture();
        let ran = false;
        const code = await main([flag], async () => ((ran = true), 0), c.stderr, c.stdout);
        assert.equal(code, 0);
        assert.equal(ran, false);
        assert.deepEqual(c.out, [`${LIBRARY_VERSION}\n`]);
    }
});

test('--quiet and --json suppress the notice', async () => {
    for (const flag of ['--quiet', '--json']) {
        const c = capture();
        await main(['--name', 'x', flag], async () => 0, c.stderr, c.stdout);
        assert.equal(c.err.length, 0);
    }
});

test('end to end: the real qodalis init scaffolds a plugin in a throwaway cwd', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ccp-test-'));
    const home = path.join(root, 'home');
    const cwd = path.join(root, 'work');
    fs.mkdirSync(home);
    fs.mkdirSync(cwd);
    try {
        const c = capture();
        const runner = (argv: string[]) =>
            run(argv, {
                env: {},
                cwd,
                homedir: home,
                stdout: c.stdout,
                stderr: c.stderr,
                stdin: { isTTY: false },
                isTTY: false,
                argv1: '/usr/local/bin/create-cli-plugin',
            });
        const code = await main(['--name', 'demo', '--description', 'x', '--no-install'], runner, c.stderr, c.stdout);
        assert.equal(code, 0, c.err.join(''));
        const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'qodalis-cli-demo', 'package.json'), 'utf-8'));
        assert.equal(pkg.name, 'demo-qodalis-plugin', 'outside the monorepo the reserved @qodalis scope is no longer the default');
        assert.equal(pkg.description, 'x');
        assert.equal(c.err.filter((t) => t.includes('create-cli-plugin notice')).length, 1);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});
