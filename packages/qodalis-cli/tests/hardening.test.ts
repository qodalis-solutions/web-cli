import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import { createRequire } from 'module';
import { ConfigStore, normalizeRegistry } from '../src/config';
import { renderWorkflow } from '../src/commands/ci';
import { withHarness } from './helpers';
import { oneJson, withStore } from './helpers/with-store';
import { samplePlugin } from './helpers/fake-store';
import { safeJson } from '../src/sanitize';

const TTY = { isTTY: true, stdinTTY: true };

test('registry: http is refused except for localhost, 127.0.0.1 and ::1; https is fine', () => {
    for (const ok of ['https://plugins.example.com', 'http://localhost:8120', 'http://127.0.0.1:1', 'http://[::1]:8120/']) {
        assert.doesNotThrow(() => normalizeRegistry(ok), ok);
    }
    for (const bad of ['http://plugins.example.com', 'http://10.0.0.5:8120', 'http://localhost.evil.com']) {
        assert.throws(() => normalizeRegistry(bad), /plain http registry/, bad);
    }
});

test('the http rule applies to config set, --registry, QODALIS_REGISTRY and the saved file (EUSAGE, exit 2)', async () => {
    await withHarness({ env: { QODALIS_REGISTRY: 'http://evil.example.com' } }, async (h) => {
        const env = await h.exec(['config', 'get', 'registry']);
        assert.equal(env.code, 2);
        assert.match(env.err, /plain http registry/);
        const flag = await h.exec(['config', 'get', 'registry', '--registry', 'http://evil.example.com']);
        assert.equal(flag.code, 2);
    });
    await withHarness({}, async (h) => {
        const set = await h.exec(['config', 'set', 'registry', 'http://evil.example.com']);
        assert.equal(set.code, 2);
        assert.equal(fs.existsSync(path.join(h.home, '.qodalisrc')), false);
        fs.writeFileSync(path.join(h.home, '.qodalisrc'), JSON.stringify({ registry: 'http://evil.example.com' }));
        const saved = await h.exec(['config', 'get', 'registry']);
        assert.equal(saved.code, 2);
        assert.match(saved.err, /plain http registry/);
    });
});

test('a redirecting registry is ENETWORK "set the registry to the final URL"; the token is never forwarded', async () => {
    let followed = false;
    const target = http.createServer((_req, res) => {
        followed = true;
        res.end('{}');
    });
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
    const targetUrl = `http://127.0.0.1:${(target.address() as { port: number }).port}`;
    const redirector = http.createServer((_req, res) => {
        res.writeHead(302, { Location: `${targetUrl}/api/me` });
        res.end();
    });
    await new Promise<void>((resolve) => redirector.listen(0, '127.0.0.1', resolve));
    try {
        const url = `http://127.0.0.1:${(redirector.address() as { port: number }).port}`;
        await withHarness({ env: { QODALIS_REGISTRY: url, QODALIS_TOKEN: 'qcli_pat_secret' } }, async (h) => {
            const result = await h.exec(['whoami'], { fetch: globalThis.fetch });
            assert.equal(result.code, 1);
            assert.match(result.err, /ENETWORK: the registry redirected the request/);
            assert.match(result.err, /set the registry to the final URL/);
            assert.equal(followed, false);
        });
    } finally {
        target.close();
        redirector.close();
        target.closeAllConnections?.();
        redirector.closeAllConnections?.();
    }
});

test('the config file is written through a temp file: a symlink is replaced, not written through; no temp file is left', async () => {
    await withHarness({}, async (h) => {
        const outside = path.join(h.root, 'outside.txt');
        fs.writeFileSync(outside, '{"registry":"https://old.example.com"}');
        const file = path.join(h.home, '.qodalisrc');
        fs.symlinkSync(outside, file);
        new ConfigStore(h.home).setRegistry('https://r.example.com');
        assert.equal(fs.lstatSync(file).isSymbolicLink(), false);
        assert.equal(fs.readFileSync(outside, 'utf-8'), '{"registry":"https://old.example.com"}');
        assert.equal(fs.statSync(file).mode & 0o777, 0o600);
        assert.deepEqual(fs.readdirSync(h.home), ['.qodalisrc']);
    });
});

test('a failed config write leaves the old file and no temp file', async () => {
    await withHarness({}, async (h) => {
        const store = new ConfigStore(h.home);
        store.setRegistry('https://r.example.com');
        // the target is a directory now: the rename fails
        fs.rmSync(store.file);
        fs.mkdirSync(store.file);
        fs.writeFileSync(path.join(store.file, 'x'), '');
        assert.throws(() => store.write({ registry: 'https://s.example.com' }), /cannot write/);
        assert.deepEqual(fs.readdirSync(h.home), ['.qodalisrc']);
    });
});

test('qd ci github pins npx to the current major', () => {
    assert.match(renderWorkflow('npm', false), /run: npx qodalis@\d+ publish --skip-npm/);
});

test('login: the URL and the waiting line go to stderr under --json and --quiet; stdout stays one document', async () => {
    await withStore(TTY, async ({ store, run }) => {
        store.addAccount('qcli_pat_browsertoken', { name: 'ada' });
        for (const flag of ['--json', '--quiet']) {
            const result = await run(['login', flag], {
                openBrowser: async (raw) => {
                    const url = new URL(raw);
                    await fetch(`http://127.0.0.1:${url.searchParams.get('port')}/callback?${new URLSearchParams({ state: url.searchParams.get('state')!, token: 'qcli_pat_browsertoken' })}`);
                },
            });
            assert.equal(result.code, 0, result.err);
            assert.match(result.err, /cli-login\?port=/);
            assert.match(result.err, /Waiting for the browser sign-in/);
            if (flag === '--json') assert.equal((oneJson(result.out) as { user: { name: string } }).user.name, 'ada');
            assert.ok(!/cli-login|Waiting for/.test(result.out));
        }
    });
});

test('login --no-browser --json pastes in a terminal; without a terminal it fails fast with EUSAGE', async () => {
    await withStore(TTY, async ({ store, run }) => {
        store.addAccount('qcli_pat_browsertoken', { name: 'ada' });
        const result = await run(['login', '--no-browser', '--json'], { prompt: { input: async () => 'qcli_pat_browsertoken' } as never });
        assert.equal(result.code, 0, result.err);
        assert.equal((oneJson(result.out) as { user: { name: string } }).user.name, 'ada');
        assert.match(result.err, /cli-login\?port=/);
    });
    await withStore({}, async ({ run }) => {
        const result = await run(['login', '--no-browser', '--json']);
        assert.equal(result.code, 2);
        assert.equal((oneJson(result.out) as { error: { code: string } }).error.code, 'EUSAGE');
    });
});

test('the login listener answers 400 to a request with another Host header', async () => {
    await withStore(TTY, async ({ store, run }) => {
        store.addAccount('qcli_pat_browsertoken', { name: 'ada' });
        const statuses: number[] = [];
        const result = await run(['login'], {
            openBrowser: async (raw) => {
                const url = new URL(raw);
                const port = Number(url.searchParams.get('port'));
                const state = url.searchParams.get('state')!;
                const query = new URLSearchParams({ state, token: 'qcli_pat_browsertoken' });
                const withHost = (host: string) =>
                    new Promise<number>((resolve, reject) => {
                        const req = http.request({ host: '127.0.0.1', port, path: `/callback?${query}`, headers: { Host: host } }, (res) => {
                            res.resume();
                            resolve(res.statusCode ?? 0);
                        });
                        req.on('error', reject);
                        req.end();
                    });
                statuses.push(await withHost('evil.example.com'), await withHost(`localhost:${port}`));
            },
        });
        assert.deepEqual(statuses, [400, 200]);
        assert.equal(result.code, 0, result.err);
    });
});

test('init: a description with quotes and backslashes yields valid JSON and valid TypeScript everywhere', async () => {
    const ts = createRequire(path.join(process.cwd(), 'noop.js'))('typescript') as typeof import('typescript');
    const description = 'Today\'s weather "quoted" \\ back\\slash `tick` ${x} <b>*bold*</b> [l](u)';
    await withHarness({}, async (h) => {
        const result = await h.exec(['init', 'weather', '-d', description, '--no-install']);
        assert.equal(result.code, 0, result.err);
        const dir = path.join(h.cwd, 'qodalis-cli-weather');
        assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8')).description, description);
        const tsFiles: string[] = [];
        const walk = (d: string) => {
            for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
                const full = path.join(d, entry.name);
                if (entry.isDirectory()) walk(full);
                else if (entry.name.endsWith('.ts')) tsFiles.push(full);
            }
        };
        walk(dir);
        assert.ok(tsFiles.length >= 6);
        for (const file of tsFiles) {
            const output = ts.transpileModule(fs.readFileSync(file, 'utf-8'), { reportDiagnostics: true, fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022 } });
            assert.deepEqual((output.diagnostics ?? []).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')), [], file);
        }
        const processor = fs.readFileSync(path.join(dir, 'src/lib/processors/cli-weather-command-processor.ts'), 'utf-8');
        // evaluating the literal gives the text back
        const literal = /description = ('(?:[^'\\]|\\.)*');/.exec(processor)![1];
        assert.equal(new Function(`return ${literal}`)(), description);
        const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf-8');
        assert.ok(!readme.includes('<b>') && !readme.includes('[l](u)'), 'markdown specials are escaped');
    });
});

test('init: --processor-name must be PascalCase (EUSAGE), and the interactive answer too', async () => {
    await withHarness({}, async (h) => {
        for (const bad of ['weather', "Evil'; process.exit(); '", 'A B', '1A']) {
            const result = await h.exec(['init', 'weather', '-p', bad, '--no-install']);
            assert.equal(result.code, 2, bad);
            assert.match(result.err, /invalid --processor-name/);
        }
        assert.equal(fs.existsSync(path.join(h.cwd, 'qodalis-cli-weather')), false);
        assert.equal((await h.exec(['init', 'weather', '-p', 'Weather2', '--no-install'])).code, 0);
    });
    await withHarness(
        {
            ...TTY,
            prompt: {
                select: async () => 'web',
                input: async (o) => (o.message.startsWith('Plugin name') ? 'asked' : o.message.startsWith('Processor') ? 'bad name' : o.message.startsWith('npm scope') ? '' : (o.default ?? '')),
            },
        },
        async (h) => {
            const result = await h.exec(['init', '--no-install']);
            assert.equal(result.code, 2);
            assert.match(result.err, /invalid processor class name/);
        },
    );
});

test('publish: --tag and --otp must be plain words, checked before anything is written or run', async () => {
    await withStore({}, async (env) => {
        env.signIn();
        fs.writeFileSync(path.join(env.h.cwd, 'package.json'), '{}');
        for (const argv of [['--tag', 'a b'], ['--tag=--registry=x'], ['--otp', '1;2']]) {
            const result = await env.run(['publish', ...argv]);
            assert.equal(result.code, 2, argv.join(' '));
            assert.match(result.err, /must contain only letters, digits/);
        }
        assert.equal(env.h.spawned.length, 0);
    });
});

test('init: a hyphenated plugin name yields valid identifiers (myLibModule, MyLib processor) in every generated .ts file', async () => {
    const ts = createRequire(path.join(process.cwd(), 'noop.js'))('typescript') as typeof import('typescript');
    await withHarness({}, async (h) => {
        const result = await h.exec(['init', 'my-lib', '--no-install']);
        assert.equal(result.code, 0, result.err);
        const dir = path.join(h.cwd, 'qodalis-cli-my-lib');
        const publicApi = fs.readFileSync(path.join(dir, 'src', 'public-api.ts'), 'utf-8');
        assert.match(publicApi, /export const myLibModule: ICliModule/);
        assert.match(fs.readFileSync(path.join(dir, 'tsup.config.ts'), 'utf-8'), /globalName: 'myLib'/);
        assert.match(fs.readFileSync(path.join(dir, 'src', 'lib', 'processors', 'cli-my-lib-command-processor.ts'), 'utf-8'), /class CliMyLibCommandProcessor/);
        const tsFiles: string[] = [];
        const walk = (d: string) => {
            for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
                const full = path.join(d, entry.name);
                if (entry.isDirectory()) walk(full);
                else if (entry.name.endsWith('.ts')) tsFiles.push(full);
            }
        };
        walk(dir);
        assert.ok(tsFiles.length >= 6);
        for (const file of tsFiles) {
            const output = ts.transpileModule(fs.readFileSync(file, 'utf-8'), { reportDiagnostics: true, fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022 } });
            assert.equal(output.diagnostics?.length ?? 0, 0, `${file}: ${JSON.stringify(output.diagnostics?.map((d) => d.messageText))}`);
        }
    });
});

const BAD = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

test('view: a description carrying an escape sequence prints no control byte, with and without colours', async () => {
    for (const isTTY of [false, true]) {
        await withStore({ isTTY, env: isTTY ? { TERM: 'xterm' } : {} }, async ({ store, run }) => {
            store.plugins.push(samplePlugin('@acme/cli-kanban', { description: 'Colourful \u001b[31mred\u001b[0m text \u009b2J end', title: 'T\u001b[2Jitle' }));
            const result = await run(['view', '@acme/cli-kanban']);
            assert.equal(result.code, 0, result.err);
            assert.match(result.out, /Colourful \[31mred\[0m text 2J end/);
            const stripOwn = (text: string) => text.replace(/\u001b\[(?:1|2|22|31|32|33|36|39)m/g, '');
            // only qd's own colour codes may carry an ESC; none can sit inside the description
            assert.doesNotMatch(stripOwn(result.out), BAD);
            assert.doesNotMatch(stripOwn(result.err), BAD);
            const line = result.out.split('\n').find((l) => l.includes('Colourful')) ?? '';
            assert.doesNotMatch(line, /\u001b/, 'the description line holds no escape byte');
        });
    }
});

test('--json escapes DEL, C1, U+2028/2029 and bidi controls; parsing gives the original text', async () => {
    const original = 'a\u009bb\u007fc\u2028d\u2029e‮f⁦g\u0085h';
    await withStore({ isTTY: false }, async ({ store, run, signIn }) => {
        signIn();
        store.plugins.push(samplePlugin('@acme/cli-kanban', { description: original }));
        for (const argv of [['search', 'kanban', '--json'], ['view', '@acme/cli-kanban', '--json']]) {
            const result = await run(argv);
            assert.equal(result.code, 0, result.err);
            assert.match(result.out, /^[\x20-\x7e\n]*$/, `${argv[0]} --json is ASCII-safe`);
            assert.ok(result.out.includes('\\u009b'));
        }
        const view = JSON.parse((await run(['view', '@acme/cli-kanban', '--json'])).out) as { description: string };
        assert.equal(view.description, original);
    });
});

test('safeJson: same document after parsing, escapes written as \\uXXXX', () => {
    const value = { s: 'x\u009by\u2028z', n: [1, null, true] };
    const text = safeJson(value);
    assert.doesNotMatch(text, new RegExp('[\\u007f-\\u009f\\u2028\\u2029]'));
    assert.deepEqual(JSON.parse(text), value);
    assert.equal(safeJson(undefined), 'null');
});
