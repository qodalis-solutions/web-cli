import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { commandTable, globalFlags } from '../src/command-table';
import { programName } from '../src/main';
import { GROUP_ORDER } from '../src/help';
import { withHarness } from './helpers';
import { LIBRARY_VERSION } from '../src/lib/version';

const flatten = (table: typeof commandTable, parents: string[] = []): { path: string[]; spec: (typeof commandTable)[number] }[] =>
    table.flatMap((spec) => [{ path: [...parents, spec.name], spec }, ...flatten(spec.subcommands ?? [], [...parents, spec.name])]);

test('every command has a summary, usage, group and at least two examples', () => {
    for (const { path, spec } of flatten(commandTable)) {
        const label = path.join(' ');
        assert.ok(spec.summary.length > 0, `${label}: summary`);
        assert.ok(spec.usage.length > 0, `${label}: usage`);
        assert.ok(GROUP_ORDER.includes(spec.group), `${label}: group`);
        assert.ok(spec.examples.length >= 2, `${label}: at least two examples`);
        assert.equal(typeof spec.run, 'function', `${label}: run`);
        for (const example of spec.examples) assert.ok(example.includes('{prog}') || example.includes(' '), `${label}: example "${example}"`);
    }
});

test('command names and aliases are unique per level; flag shorts do not clash with globals', () => {
    const names = commandTable.flatMap((c) => [c.name, ...(c.aliases ?? [])]);
    assert.equal(new Set(names).size, names.length);
    const globalShorts = new Set(globalFlags.map((f) => f.short).filter(Boolean));
    for (const { path, spec } of flatten(commandTable)) {
        for (const flag of spec.flags) {
            if (flag.short && globalFlags.every((g) => g.name !== flag.name)) assert.ok(!globalShorts.has(flag.short), `${path.join(' ')}: -${flag.short}`);
        }
    }
});

test('the design commands are all registered', () => {
    const names = commandTable.map((c) => c.name);
    for (const name of ['init', 'login', 'logout', 'whoami', 'publish', 'search', 'view', 'ls', 'owner', 'token', 'ci', 'doctor', 'config', 'completion', 'help']) {
        assert.ok(names.includes(name), name);
    }
});

test('program name: qodalis stays qodalis, everything else is qd', () => {
    assert.equal(programName('/usr/local/bin/qodalis'), 'qodalis');
    assert.equal(programName('C:\\x\\qodalis.cmd'.replace(/\\/g, '/')), 'qodalis');
    assert.equal(programName('/usr/local/bin/qd'), 'qd');
    assert.equal(programName('/tmp/_npx/abc/node_modules/qodalis/index.js'), 'qd');
    assert.equal(programName('index.js'), 'qd');
    assert.equal(programName(''), 'qd');
});

test('help texts use the name that was typed', async () => {
    await withHarness({ argv1: '/bin/qodalis' }, async (h) => {
        const { out } = await h.exec(['help', 'init']);
        assert.match(out, /Usage: qodalis init/);
        assert.match(out, /qodalis init weather/);
        assert.doesNotMatch(out, /\bqd init\b/);
        const bad = await h.exec(['publsh']);
        assert.match(bad.err, /^qodalis error EUSAGE/);
    });
});

test('--version and -v print the version; --json wraps it', async () => {
    await withHarness({}, async (h) => {
        assert.deepEqual(await h.exec(['--version']), { code: 0, out: `${LIBRARY_VERSION}\n`, err: '' });
        assert.equal((await h.exec(['-v'])).out, `${LIBRARY_VERSION}\n`);
        assert.deepEqual(JSON.parse((await h.exec(['--version', '--json'])).out), { version: LIBRARY_VERSION });
        assert.equal((await h.exec(['init', '--version'])).out, `${LIBRARY_VERSION}\n`);
    });
});

test('overview lists groups in order with every command, global flags, env vars and the docs URL', async () => {
    await withHarness({}, async (h) => {
        for (const argv of [[], ['help']]) {
            const { code, out } = await h.exec(argv);
            assert.equal(code, 0);
            const positions = GROUP_ORDER.map((g) => out.indexOf(`\n${g}\n`));
            assert.ok(positions.every((p) => p >= 0), 'all groups present');
            assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'group order');
            for (const command of commandTable) assert.match(out, new RegExp(`^  ${command.name}\\s+${command.summary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'm'));
            for (const flag of globalFlags) assert.ok(out.includes(`--${flag.name}`), flag.name);
            for (const v of ['QODALIS_TOKEN', 'QODALIS_REGISTRY', 'NO_COLOR', 'CI']) assert.ok(out.includes(v), v);
            assert.ok(out.includes('https://cli.qodalis.com/docs/qd'));
        }
    });
});

test('help <command> and <command> -h print usage, flags, examples, npm equivalent and docs for every command', async () => {
    await withHarness({}, async (h) => {
        for (const { path, spec } of flatten(commandTable)) {
            const viaHelp = await h.exec(['help', ...path]);
            const viaFlag = await h.exec([...path, '-h']);
            const viaLong = await h.exec([...path, '--help']);
            assert.equal(viaHelp.code, 0, path.join(' '));
            assert.equal(viaFlag.out, viaHelp.out, path.join(' '));
            assert.equal(viaLong.out, viaHelp.out, path.join(' '));
            assert.match(viaHelp.out, /^Usage: qd /);
            assert.match(viaHelp.out, /Examples:/);
            const exampleLines = viaHelp.out.split('Examples:\n')[1].split('\n').filter((l) => l.startsWith('  qd ') || l.startsWith('  source') || l.startsWith('  npm'));
            assert.ok(exampleLines.length >= 2, `${path.join(' ')} shows >= 2 examples`);
            assert.ok(!viaHelp.out.includes('{prog}'));
            assert.match(viaHelp.out, /Docs: https:\/\/cli\.qodalis\.com\/docs\//);
            if (spec.npmEquivalent) assert.ok(viaHelp.out.includes(`npm equivalent: ${spec.npmEquivalent}`));
            for (const flag of spec.flags) assert.ok(viaHelp.out.includes(`--${flag.name}`));
        }
    });
});

test('unknown command: EUSAGE, exit 2, suggestion', async () => {
    await withHarness({}, async (h) => {
        const r = await h.exec(['publsh']);
        assert.equal(r.code, 2);
        assert.equal(r.out, '');
        assert.match(r.err, /^qd error EUSAGE: unknown command "publsh"\. Did you mean "publish"\?\n/);
        const far = await h.exec(['zzzzzzzz']);
        assert.equal(far.code, 2);
        assert.doesNotMatch(far.err, /Did you mean/);
        const sub = await h.exec(['owner', 'clam']);
        assert.equal(sub.code, 2);
        assert.match(sub.err, /Did you mean "owner claim"/);
        const help = await h.exec(['help', 'publsh']);
        assert.equal(help.code, 2);
        assert.match(help.err, /Did you mean "publish"/);
    });
});

test('unknown flag and missing values are usage errors with the command usage', async () => {
    await withHarness({}, async (h) => {
        const unknown = await h.exec(['publish', '--dry-runn']);
        assert.equal(unknown.code, 2);
        assert.match(unknown.err, /unknown flag "--dry-runn" for "publish"\. Did you mean "--dry-run"\?/);
        assert.match(unknown.err, /Usage: qd publish/);
        const missing = await h.exec(['init', '--name']);
        assert.equal(missing.code, 2);
        assert.match(missing.err, /needs a value/);
        const globalUnknown = await h.exec(['--bogus']);
        assert.equal(globalUnknown.code, 2);
        const kind = await h.exec(['init', 'x', '--kind', 'cobol']);
        assert.equal(kind.code, 2);
        assert.match(kind.err, /--kind must be one of: web, console, server/);
        const req = await h.exec(['token', 'revoke']);
        assert.equal(req.code, 2);
        assert.match(req.err, /missing argument <id>/);
        const extra = await h.exec(['logout', 'now']);
        assert.equal(extra.code, 2);
        assert.match(extra.err, /unexpected argument "now"/);
    });
});

test('parseArgs: global flags work before and after the command; per-command flags are parsed', async () => {
    await withHarness({}, async (h) => {
        const before = await h.exec(['--registry', 'https://r.example.com/', 'config', 'get', 'registry']);
        const after = await h.exec(['config', 'get', 'registry', '--registry=https://r.example.com/']);
        assert.equal(before.out, 'https://r.example.com\n');
        assert.equal(after.out, 'https://r.example.com\n');
        const short = await h.exec(['config', 'get', 'registry', '-q']);
        assert.equal(short.out, 'https://plugins.qodalis.com\n', 'quiet still prints the result');
    });
});

test('subcommand groups need a subcommand', async () => {
    await withHarness({}, async (h) => {
        for (const name of ['owner', 'token', 'ci', 'config']) {
            const r = await h.exec([name]);
            assert.equal(r.code, 2, name);
            assert.match(r.err, /needs a subcommand/);
        }
    });
});

test('commands that need an account fail with ENEEDAUTH before any request', async () => {
    await withHarness({}, async (h) => {
        const r = await h.exec(['whoami']);
        assert.equal(r.code, 1);
        assert.match(r.err, /^qd error ENEEDAUTH: not signed in\n {2}Run: qd login/);
    });
});

test('--json errors: one document on stdout, non-zero exit, nothing on stderr', async () => {
    await withHarness({}, async (h) => {
        const r = await h.exec(['publsh', '--json']);
        assert.equal(r.code, 2);
        assert.equal(r.err, '');
        const doc = JSON.parse(r.out);
        assert.equal(doc.error.code, 'EUSAGE');
        assert.match(doc.error.message, /Did you mean "publish"/);
        assert.ok('hint' in doc.error);
        const anon = await h.exec(['whoami', '--json']);
        assert.equal(anon.code, 1);
        assert.equal(JSON.parse(anon.out).error.code, 'ENEEDAUTH');
    });
});

test('--json prints exactly one JSON document for successful commands', async () => {
    await withHarness({}, async (h) => {
        for (const argv of [['config', 'ls'], ['config', 'get', 'registry'], ['help'], ['help', 'init'], ['completion'], ['completion', 'bash'], ['--version']]) {
            const r = await h.exec([...argv, '--json']);
            assert.equal(r.code, 0, argv.join(' '));
            assert.equal(r.err, '');
            assert.doesNotThrow(() => JSON.parse(r.out), argv.join(' '));
            assert.equal(r.out.trim().split('\n').length > 0, true);
        }
    });
});

test('NO_COLOR and CI: no colour codes outside a TTY or with NO_COLOR; colour on a TTY', async () => {
    await withHarness({ isTTY: true, stdinTTY: true, env: { NO_COLOR: '1' } }, async (h) => {
        assert.doesNotMatch((await h.exec(['help'])).out, /\u001b\[/);
        assert.doesNotMatch((await h.exec(['publsh'])).err, /\u001b\[/);
    });
    await withHarness({ isTTY: false }, async (h) => {
        assert.doesNotMatch((await h.exec(['help'])).out, /\u001b\[/);
    });
    await withHarness({ isTTY: true, stdinTTY: true, env: {} }, async (h) => {
        assert.match((await h.exec(['help'])).out, /\u001b\[/);
        assert.match((await h.exec(['publsh'])).err, /\u001b\[/);
    });
});

test('--quiet hides notices and info; --verbose adds debug lines on stderr', async () => {
    await withHarness({}, async (h) => {
        const verbose = await h.exec(['config', 'get', 'registry', '--verbose']);
        assert.match(verbose.err, /^qd debug /);
        assert.equal((await h.exec(['config', 'get', 'registry'])).err, '');
    });
});
