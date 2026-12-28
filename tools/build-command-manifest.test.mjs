/**
 * build-command-manifest turns a package's `src/lib/commands.ts` (`export const processors`) into
 * `src/lib/commands.manifest.ts`: plain data, no functions. `--check` exits 1 and names stale files without writing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tool = join(root, 'tools/build-command-manifest.mjs');

const goodSource = (description = 'Says hello') => `
import { ICliCommandProcessor } from '@qodalis/cli-core';

class SubProcessor {
    command = 'shout';
    description = 'Shouts';
    processCommand() {}
}

class HelloProcessor {
    command = 'hello';
    aliases = ['hi'];
    description = ${JSON.stringify(description)};
    valueRequired = true;
    parameters = [
        { name: 'name', description: 'Who', type: 'string', required: true, validator: (v: unknown) => ({ valid: !!v }) },
        { name: 'times', description: 'How often', type: 'number', defaultValue: 1 },
    ];
    configurationOptions = [{ key: 'greeting', label: 'Greeting', type: 'string', defaultValue: 'hello', onChange: () => {} }];
    processors = [new SubProcessor()];
    processCommand() {}
}

export const processors: ICliCommandProcessor[] = [new HelloProcessor() as unknown as ICliCommandProcessor];
`;

/** A fixture package under a temp directory. */
function fixture(source = goodSource()) {
    const dir = mkdtempSync(join(tmpdir(), 'build-manifest-'));
    mkdirSync(join(dir, 'src/lib'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: '@fixture/hello' }));
    writeFileSync(join(dir, 'src/lib/commands.ts'), source);
    return dir;
}

const run = (...args) => spawnSync(process.execPath, [tool, ...args], { cwd: root, encoding: 'utf8' });
const manifestOf = (dir) => join(dir, 'src/lib/commands.manifest.ts');

test('generates names, nested commands and no validator', () => {
    const dir = fixture();
    try {
        const r = run(dir);
        assert.equal(r.status, 0, r.stderr);
        const out = readFileSync(manifestOf(dir), 'utf8');
        assert.match(out, /generated/i);
        assert.match(out, /Do not edit/i);
        assert.match(out, /node tools\/build-command-manifest\.mjs /);
        assert.match(out, /import \{ CliLazyCommandManifest \} from '@qodalis\/cli-core';/);
        assert.match(out, /export const manifest: CliLazyCommandManifest\[\] = \[/);
        for (const name of ['hello', 'hi', 'shout', 'times', 'greeting', 'Says hello']) assert.ok(out.includes(name), name);
        assert.ok(!out.includes('validator'), 'validator dropped');
        assert.ok(!out.includes('onChange'), 'function-valued properties dropped');
        assert.ok(out.indexOf('processors') > out.indexOf('configurationOptions'), 'sub-commands nested after the other fields');
        assert.match(out, /defaultValue: 1/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the generated file is formatted (Prettier leaves it unchanged)', () => {
    const dir = fixture();
    try {
        assert.equal(run(dir).status, 0);
        // The fixture lives outside the repo, so format it as a file of the repo (its .editorconfig) and compare
        const content = readFileSync(manifestOf(dir), 'utf8');
        const r = spawnSync(
            join(root, 'node_modules/.bin/prettier'),
            ['--stdin-filepath', join(root, 'packages/commands.manifest.ts')],
            { cwd: root, encoding: 'utf8', input: content },
        );
        assert.equal(r.status, 0, r.stderr);
        assert.equal(r.stdout, content);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('--check passes after generating, fails (without writing) after the source changed', () => {
    const dir = fixture();
    try {
        assert.equal(run(dir).status, 0);
        assert.equal(run('--check', dir).status, 0);
        writeFileSync(join(dir, 'src/lib/commands.ts'), goodSource('Says hello, edited'));
        const before = readFileSync(manifestOf(dir), 'utf8');
        const r = run('--check', dir);
        assert.equal(r.status, 1);
        assert.ok((r.stderr + r.stdout).includes('commands.manifest.ts'), 'names the stale file');
        assert.equal(readFileSync(manifestOf(dir), 'utf8'), before, '--check does not write');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('--check fails when the manifest is missing', () => {
    const dir = fixture();
    try {
        const r = run('--check', dir);
        assert.equal(r.status, 1);
        assert.ok(!existsSync(manifestOf(dir)));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('--check without directories succeeds when no package has commands.ts', () => {
    const empty = mkdtempSync(join(tmpdir(), 'build-manifest-root-'));
    try {
        const r = run('--check', '--root', empty);
        assert.equal(r.status, 0, r.stderr);
        assert.equal(r.stdout.trim().split('\n').length, 1);
    } finally {
        rmSync(empty, { recursive: true, force: true });
    }
});

test('an unknown option is an error and writes nothing', () => {
    const dir = fixture();
    try {
        const r = run('--chek', dir);
        assert.equal(r.status, 1);
        assert.match(r.stderr, /Unknown option --chek/);
        assert.match(r.stderr, /usage:/);
        assert.ok(!existsSync(manifestOf(dir)));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the stale message gives the command with the package directory', () => {
    const dir = fixture();
    try {
        const r = run('--check', dir);
        assert.equal(r.status, 1);
        assert.ok(r.stderr.includes(`Run: node tools/build-command-manifest.mjs ${dir}`), r.stderr);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a bundled CommonJS dependency that requires a Node builtin works', () => {
    const dir = fixture();
    try {
        mkdirSync(join(dir, 'node_modules/cjsdep'), { recursive: true });
        writeFileSync(join(dir, 'node_modules/cjsdep/index.js'), "const os = require('os'); module.exports = { sep: typeof os.EOL };");
        writeFileSync(
            join(dir, 'src/lib/commands.ts'),
            "import { sep } from 'cjsdep';\nclass P { command = 'cjs'; description = sep; processCommand() {} }\nexport const processors = [new P()];\n",
        );
        const r = run(dir);
        assert.equal(r.status, 0, r.stderr);
        assert.ok(readFileSync(manifestOf(dir), 'utf8').includes("description: 'string'"));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a bundling failure is one line naming the package', () => {
    const dir = fixture("import './missing-file';\nexport const processors = [];\n");
    try {
        const r = run(dir);
        assert.equal(r.status, 1);
        const lines = r.stderr.trim().split('\n');
        assert.equal(lines.length, 1, r.stderr);
        assert.match(lines[0], /^@fixture\/hello: cannot bundle src\/lib\/commands\.ts/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the class named is the package class, not a native one the constructor called', () => {
    const dir = fixture(`
class Broken {
    command = 'x';
    constructor() { new URL('not a url'); }
    processCommand() {}
}
export const processors = [new Broken()];
`);
    try {
        const r = run(dir);
        assert.equal(r.status, 1);
        assert.match(r.stderr, /@fixture\/hello: Broken cannot be constructed outside a browser/);
        assert.ok(!r.stderr.includes('URL cannot'));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the same command (or alias) twice at one level exits 1, also in sub-commands', () => {
    const dup = (extra) => `
class A { command = 'a'; aliases = ['b']; processCommand() {} }
class B { command = 'b'; processCommand() {} }
class S { command = 's'; processors = ${extra}; processCommand() {} }
export const processors = [new S()];
export const other = [new A(), new B()];
`;
    const dir = fixture(dup('[new A(), new B()]'));
    try {
        const r = run(dir);
        assert.equal(r.status, 1);
        assert.match(r.stderr, /@fixture\/hello: command 's b' is defined twice/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a processor without a command exits 1 naming the package', () => {
    const dir = fixture("class N { processCommand() {} }\nexport const processors = [new N()];\n");
    try {
        const r = run(dir);
        assert.equal(r.status, 1);
        assert.match(r.stderr, /@fixture\/hello: a processor has no `command`/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a processor that cannot be constructed outside a browser exits 1 naming package and class', () => {
    const dir = fixture(`
class NeedsBrowser {
    command = 'x';
    constructor() { throw new Error('boom'); }
    processCommand() {}
}
export const processors = [new NeedsBrowser()];
`);
    try {
        const r = run(dir);
        assert.equal(r.status, 1);
        assert.match(r.stderr, /@fixture\/hello: NeedsBrowser cannot be constructed outside a browser: boom/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('browser globals are stubbed so a processor touching them at construction works', () => {
    const dir = fixture(`
class Dom {
    command = 'dom';
    description = String(typeof window.matchMedia) + localStorage.getItem('x') + document.createElement('div').tagName;
    constructor() { localStorage.setItem('x', '1'); document.body.appendChild(document.createElement('div')); }
    processCommand() {}
}
export const processors = [new Dom()];
`);
    try {
        const r = run(dir);
        assert.equal(r.status, 0, r.stderr);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('data that cannot be serialized exits 1 naming package, command and property', () => {
    const dir = fixture(`
class P {
    command = 'when';
    parameters = [{ name: 'at', description: 'd', type: 'string', defaultValue: new Date(0) }];
    processCommand() {}
}
export const processors = [new P()];
`);
    try {
        const r = run(dir);
        assert.equal(r.status, 1);
        assert.match(r.stderr, /@fixture\/hello/);
        assert.match(r.stderr, /when/);
        assert.match(r.stderr, /parameters\[0\]\.defaultValue/);
        assert.ok(!existsSync(manifestOf(dir)));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('--check fails on a manifest left behind after its commands.ts was deleted', () => {
    const dir = fixture();
    try {
        assert.equal(run(dir).status, 0);
        assert.equal(run('--check', dir).status, 0);
        rmSync(join(dir, 'src/lib/commands.ts'));
        const r = run('--check', dir);
        assert.equal(r.status, 1);
        assert.match(r.stderr, /left behind/);
        assert.match(r.stderr, /commands\.manifest\.ts/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('--check finds a left-behind manifest while scanning a repo', () => {
    const repo = mkdtempSync(join(tmpdir(), 'build-manifest-repo-'));
    try {
        const pkg = join(repo, 'packages/plugins/gone/src/lib');
        mkdirSync(pkg, { recursive: true });
        writeFileSync(join(pkg, 'commands.manifest.ts'), 'export const manifest = [];\n');
        const r = run('--check', '--root', repo);
        assert.equal(r.status, 1);
        assert.match(r.stderr, /left behind/);
    } finally {
        rmSync(repo, { recursive: true, force: true });
    }
});
