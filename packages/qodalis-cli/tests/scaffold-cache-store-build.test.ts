import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'fs';
import * as path from 'path';
import { withHarness } from './helpers';

// Builds and tests a generated cache-store project for real, against the LOCAL server packages (the store contract is newer than the last
// published servers, see "Release order" below). Opt-in like scaffold-build.test.ts: QD_TEST_BUILD=1 (network: npm install). Where the servers are:
//   QD_SERVER_NODE    the cli-server-node checkout (default <workspace>/cli-server-node); packages/abstractions must be built (dist/)
//   QD_SERVER_PYTHON  the cli-server-python checkout (default <workspace>/cli-server-python); its .venv/bin/python has the abstractions, pytest, fastapi
//   QD_PYTHON         a Python that can import qodalis_cli_server_abstractions, pytest and fastapi (default QD_SERVER_PYTHON/.venv/bin/python)
//   QD_SERVER_DOTNET  the cli-server-dotnet checkout (default <workspace>/cli-server-dotnet); the generated project references its src/Qodalis.Cli
//   QD_DOTNET_ROOT    the dotnet install to put first on PATH (default: whatever is on PATH)
// <workspace> is the folder that holds web-cli next to the server checkouts. Each test skips when its server is not there.
//
// Release order: the generated Node project asks for @qodalis/cli-server-abstractions ^1.0.0-beta.53, whose published versions up to beta.57 do not
// export ICliCacheStore and the cache helpers (the contract is on the develop of the servers), so `npm install && npm run build` of a project
// generated today fails against the registry until the next server release; Python and .NET likewise (qodalis-cli-server-abstractions and Qodalis.Cli).
// The tests below therefore point the project at the local checkouts.
const enabled = process.env.QD_TEST_BUILD === '1';
const workspace = path.resolve(process.cwd(), '../../..');
const serverDir = (variable: string, folder: string): string => process.env[variable] ?? path.join(workspace, folder);

function run(command: string, args: string[], cwd: string, env: Record<string, string> = {}): void {
    const r = spawnSync(command, args, { cwd, encoding: 'utf-8', env: { ...process.env, ...env }, timeout: 900_000 });
    assert.equal(r.status, 0, `${command} ${args.join(' ')} failed in ${cwd}:\n${r.stdout}\n${r.stderr}`.slice(0, 6000));
}

/** The `skip` option of a test: why it does not run, or false. */
const skipUnless = (available: boolean, missing: string): string | false => (!enabled ? 'set QD_TEST_BUILD=1 to build generated projects (network)' : available ? false : missing);

const nodeAbstractions = path.join(serverDir('QD_SERVER_NODE', 'cli-server-node'), 'packages', 'abstractions');
const hasNode = fs.existsSync(path.join(nodeAbstractions, 'dist', 'cache', 'cli-cache.d.ts'));
const pythonDir = serverDir('QD_SERVER_PYTHON', 'cli-server-python');
const python = process.env.QD_PYTHON ?? path.join(pythonDir, '.venv', 'bin', 'python');
const hasPython = fs.existsSync(python);
const dotnetServer = path.join(serverDir('QD_SERVER_DOTNET', 'cli-server-dotnet'), 'src', 'Qodalis.Cli', 'Qodalis.Cli.csproj');
const dotnetEnv: Record<string, string> = process.env.QD_DOTNET_ROOT ? { PATH: `${process.env.QD_DOTNET_ROOT}${path.delimiter}${process.env.PATH ?? ''}`, DOTNET_ROOT: process.env.QD_DOTNET_ROOT } : {};
const hasDotnet = fs.existsSync(dotnetServer) && spawnSync('dotnet', ['--version'], { env: { ...process.env, ...dotnetEnv } }).status === 0;

async function generate(root: string, cwd: string, exec: (argv: string[]) => Promise<{ code: number; err: string; out: string }>, platform: string): Promise<string> {
    const r = await exec(['init', 'my-cache', '--kind', 'server', '--template', 'cache-store', '--scope', 'acme', '--platform', platform, '--no-install', '--json']);
    assert.equal(r.code, 0, r.err);
    const dir = JSON.parse(r.out).dir as string;
    assert.ok(dir.startsWith(cwd), root);
    return dir;
}

test('a generated cache-store project (node) installs, builds and passes its tests against the local abstractions', { skip: skipUnless(hasNode, `no built packages/abstractions in ${nodeAbstractions} (set QD_SERVER_NODE)`) }, async () => {
    await withHarness({}, async (h) => {
        const dir = await generate(h.root, h.cwd, h.exec, 'node');
        // a copy of the built abstractions: the project links it (file:) instead of the registry's older release, and the checkout stays untouched
        const local = path.join(h.root, 'abstractions');
        fs.mkdirSync(local);
        fs.cpSync(path.join(nodeAbstractions, 'dist'), path.join(local, 'dist'), { recursive: true });
        fs.copyFileSync(path.join(nodeAbstractions, 'package.json'), path.join(local, 'package.json'));
        const pkgFile = path.join(dir, 'package.json');
        const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf-8'));
        pkg.devDependencies['@qodalis/cli-server-abstractions'] = `file:${local}`;
        fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 4));
        run('npm', ['install', '--no-audit', '--no-fund'], dir);
        run('npm', ['run', 'build'], dir);
        run('npm', ['test'], dir);
        assert.ok(fs.existsSync(path.join(dir, 'dist', 'plugin.js')));
        fs.rmSync(path.join(dir, 'node_modules'), { recursive: true, force: true });
    });
});

test('a generated cache-store project (python) passes its tests against the local abstractions', { skip: skipUnless(hasPython, `no Python at ${python} (set QD_PYTHON or QD_SERVER_PYTHON)`) }, async () => {
    await withHarness({}, async (h) => {
        const dir = await generate(h.root, h.cwd, h.exec, 'node,python');
        const py = path.join(dir, 'python');
        run(python, ['-m', 'pytest', '-p', 'no:cacheprovider', '-q', 'tests'], py, { PYTHONPATH: py, PYTHONDONTWRITEBYTECODE: '1' });
    });
});

test('a generated cache-store project (.NET) builds and passes its tests against the local Qodalis.Cli project', { skip: skipUnless(hasDotnet, `no dotnet or no ${dotnetServer} (set QD_SERVER_DOTNET, QD_DOTNET_ROOT)`) }, async () => {
    await withHarness({}, async (h) => {
        const dir = await generate(h.root, h.cwd, h.exec, 'node,dotnet');
        const cs = path.join(dir, 'dotnet');
        const project = path.join(cs, 'Acme.Qodalis.MyCache.csproj');
        const text = fs.readFileSync(project, 'utf-8');
        const reference = /<PackageReference Include="Qodalis\.Cli" Version="[^"]+" \/>/;
        assert.match(text, reference);
        fs.writeFileSync(project, text.replace(reference, `<ProjectReference Include="${dotnetServer}" />`));
        // --artifacts-path keeps every bin/ and obj/ (the referenced server projects' too) inside the temp folder; no .nupkg is written next to the server
        run('dotnet', ['test', path.join('tests', 'Acme.Qodalis.MyCache.Tests.csproj'), '--artifacts-path', path.join(h.root, 'artifacts'), '-p:GeneratePackageOnBuild=false', '-nologo', '-v', 'q'], cs, { ...dotnetEnv, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' });
    });
});
