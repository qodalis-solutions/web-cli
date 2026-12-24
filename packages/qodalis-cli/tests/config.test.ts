import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { ConfigStore, MASK, normalizeRegistry } from '../src/config';
import { withHarness } from './helpers';

const mode = (file: string) => fs.statSync(file).mode & 0o777;

test('normalizeRegistry strips trailing slashes and rejects non-http(s) values', () => {
    assert.equal(normalizeRegistry('https://plugins.qodalis.com/'), 'https://plugins.qodalis.com');
    assert.equal(normalizeRegistry('http://localhost:8120///'), 'http://localhost:8120');
    assert.throws(() => normalizeRegistry('ftp://x.example.com'), /EUSAGE|http\(s\)/);
    assert.throws(() => normalizeRegistry('not a url'), /not a URL/);
});

test('the config file is created with mode 0600 and a wider existing file is narrowed on rewrite', async () => {
    await withHarness({}, async (h) => {
        const file = path.join(h.home, '.qodalisrc');
        await h.exec(['config', 'set', 'registry', 'https://r.example.com']);
        assert.equal(mode(file), 0o600);
        fs.chmodSync(file, 0o644);
        await h.exec(['config', 'set', 'registry', 'https://s.example.com']);
        assert.equal(mode(file), 0o600);
        assert.equal(JSON.parse(fs.readFileSync(file, 'utf-8')).registry, 'https://s.example.com');
    });
});

test('config get/set/ls', async () => {
    await withHarness({}, async (h) => {
        assert.equal((await h.exec(['config', 'get', 'registry'])).out, 'https://plugins.qodalis.com\n');
        const set = await h.exec(['config', 'set', 'registry', 'https://r.example.com/']);
        assert.equal(set.out, 'registry = https://r.example.com\n');
        assert.equal((await h.exec(['config', 'get', 'registry'])).out, 'https://r.example.com\n');
        assert.match((await h.exec(['config', 'ls'])).out, /registry = https:\/\/r\.example\.com\n/);
        assert.deepEqual(JSON.parse((await h.exec(['config', 'get', 'registry', '--json'])).out), { key: 'registry', value: 'https://r.example.com' });

        const badUrl = await h.exec(['config', 'set', 'registry', 'ftp://x']);
        assert.equal(badUrl.code, 2);
        const badKey = await h.exec(['config', 'set', 'color', 'red']);
        assert.equal(badKey.code, 2);
        assert.match(badKey.err, /unknown config key "color"/);
        assert.equal((await h.exec(['config', 'get', 'color'])).code, 2);
        const tokens = await h.exec(['config', 'set', 'tokens', 'x']);
        assert.equal(tokens.code, 2);
    });
});

test('registry precedence: --registry > QODALIS_REGISTRY > file > default', async () => {
    await withHarness({ env: { QODALIS_REGISTRY: 'https://env.example.com/' } }, async (h) => {
        assert.equal((await h.exec(['config', 'get', 'registry'])).out, 'https://env.example.com\n');
        assert.equal((await h.exec(['config', 'get', 'registry', '--registry', 'https://flag.example.com'])).out, 'https://flag.example.com\n');
        new ConfigStore(h.home).setRegistry('https://file.example.com');
        assert.equal((await h.exec(['config', 'get', 'registry'])).out, 'https://env.example.com\n', 'env beats the file');
    });
    await withHarness({}, async (h) => {
        new ConfigStore(h.home).setRegistry('https://file.example.com');
        assert.equal((await h.exec(['config', 'get', 'registry'])).out, 'https://file.example.com\n');
    });
});

test('tokens: save, load, remove per normalised registry; the file stays 0600', async () => {
    await withHarness({}, async (h) => {
        const store = new ConfigStore(h.home);
        assert.equal(store.loadToken('https://plugins.qodalis.com'), undefined);
        store.saveToken('https://plugins.qodalis.com/', 'qcli_pat_secret1', 'alice');
        store.saveToken('https://other.example.com', 'qcli_pat_secret2');
        assert.deepEqual(store.loadToken('https://plugins.qodalis.com'), { token: 'qcli_pat_secret1', user: 'alice' });
        assert.equal(mode(store.file), 0o600);
        assert.equal(store.removeToken('https://plugins.qodalis.com/'), true);
        assert.equal(store.removeToken('https://plugins.qodalis.com'), false);
        assert.equal(store.loadToken('https://other.example.com')?.token, 'qcli_pat_secret2');
    });
});

test('config ls and config get never print a token', async () => {
    await withHarness({}, async (h) => {
        const store = new ConfigStore(h.home);
        store.saveToken('https://plugins.qodalis.com', 'qcli_pat_topsecret', 'alice');
        for (const argv of [['config', 'ls'], ['config', 'ls', '--json'], ['config', 'get', 'tokens'], ['config', 'get', 'tokens', '--json'], ['config', 'get', 'tokens.https://plugins.qodalis.com']]) {
            const r = await h.exec(argv);
            assert.equal(r.code, 0, argv.join(' '));
            assert.ok(!r.out.includes('topsecret'), argv.join(' '));
            assert.ok(!r.err.includes('topsecret'));
            assert.ok(r.out.includes(MASK), argv.join(' '));
        }
        const missing = await h.exec(['config', 'get', 'tokens.https://nope.example.com']);
        assert.equal(missing.code, 2);
    });
});

test('token resolution: --token > QODALIS_TOKEN > saved', async () => {
    const { createContext } = await import('../src/context');
    const { commandTable } = await import('../src/command-table');
    await withHarness({ env: { QODALIS_TOKEN: 'from-env' } }, async (h) => {
        new ConfigStore(h.home).saveToken('https://plugins.qodalis.com', 'from-file');
        const make = (flags: Record<string, string | boolean>, env: Record<string, string | undefined>) =>
            createContext({
                deps: { env, cwd: h.cwd, homedir: h.home, stdout: () => undefined, stderr: () => undefined, stdin: {}, isTTY: false, argv1: 'qd' } as never,
                prog: 'qd',
                commands: commandTable,
                flags,
            });
        assert.deepEqual(make({ token: 'from-flag' }, { QODALIS_TOKEN: 'from-env' }).getToken(), { token: 'from-flag', source: 'flag' });
        assert.deepEqual(make({}, { QODALIS_TOKEN: 'from-env' }).getToken(), { token: 'from-env', source: 'env' });
        assert.deepEqual(make({}, {}).getToken(), { token: 'from-file', source: 'saved' });
        assert.equal(make({ registry: 'https://other.example.com' }, {}).getToken(), undefined, 'tokens are per registry');
        assert.throws(() => make({ registry: 'https://other.example.com' }, {}).requireToken(), (e: { code: string }) => e.code === 'ENEEDAUTH');
    });
});

test('a corrupt config file is an ECONFIG error', async () => {
    await withHarness({}, async (h) => {
        fs.writeFileSync(path.join(h.home, '.qodalisrc'), '{nope');
        const r = await h.exec(['config', 'ls']);
        assert.equal(r.code, 1);
        assert.match(r.err, /^qd error ECONFIG/);
    });
});
