import type { Context } from '../context';
import { QdError } from '../errors';
import type { Parsed } from '../command';
import { normalizeScope, validateFullPackageName } from '../scaffold';
import { scaffoldConsolePlugin } from '../scaffold/console';
import { scaffoldServerPlugin } from '../scaffold/server';
import type { ScaffoldResult } from '../scaffold';
import {
    ConsoleAnswers,
    PluginKind,
    ServerAnswers,
    ServerPlatform,
    deriveConsolePackageName,
    deriveDotnetPackageName,
    derivePythonPackageName,
    deriveServerPackageName,
    parsePlatforms,
    pythonModuleName,
    scopeOfPackage,
    titleOf,
    validateKindName,
} from '../scaffold/names';
import { CONSOLE_PLUGINS_URL, PUBLISHING_GUIDE_URL, SERVER_PLUGINS_URL, askScope } from './init-shared';

type Flags = Parsed['flags'];

const PLATFORM_CHOICES: { value: string; name: string }[] = [
    { value: 'node', name: 'Node.js only' },
    { value: 'node,python', name: 'Node.js and Python' },
    { value: 'node,dotnet', name: 'Node.js and .NET' },
    { value: 'node,python,dotnet', name: 'Node.js, Python and .NET' },
];

const DEFAULT_ICON: Record<'console' | 'server', string> = { console: '📄', server: '🧩' };

/** One emoji-sized token: at most 8 UTF-16 units, no whitespace. */
export function validateIcon(value: string): true | string {
    if (!value.trim()) return 'The icon is required (one emoji)';
    if (/\s/.test(value) || value.length > 8) return 'Use a single emoji';
    return true;
}

export function validateTitle(value: string): true | string {
    if (!value.trim()) return 'The title is required';
    if (value.length > 60 || /[\r\n]/.test(value)) return 'At most 60 characters, one line';
    return true;
}

const fail = (message: string, hint: string): never => {
    throw new QdError('EUSAGE', message, { hint });
};

function defaultDescription(kind: 'console' | 'server', name: string): string {
    return kind === 'console' ? `Console page for ${name}` : `Server plugin for ${name}`;
}

/** `qd init --kind console|server`: validates the flags, asks what is missing in a terminal, scaffolds, installs and prints the next steps. */
export async function initProject(ctx: Context, kind: Exclude<PluginKind, 'web'>, flags: Flags, args: string[]): Promise<void> {
    const prog = ctx.prog;
    if (flags['processor-name'] !== undefined) fail('--processor-name is only valid for web plugins (--kind web)', `Usage: ${prog} init [name] --kind ${kind}`);
    if (kind === 'console' && flags.platform !== undefined) fail('--platform is only valid for server plugins (--kind server)', `Usage: ${prog} init [name] --kind console`);

    const scopeFlag = flags.scope as string | undefined;
    const packageFlag = flags.package as string | undefined;
    const flagScope = scopeFlag ? normalizeScope(prog, scopeFlag) : undefined;
    const flagPackage = packageFlag ? validateFullPackageName(prog, packageFlag) : undefined;
    const platformFlag = flags.platform as string | undefined;
    const flagPlatforms = kind === 'server' && platformFlag !== undefined ? parsePlatforms(prog, platformFlag) : undefined;
    if (flags.title !== undefined) {
        const ok = validateTitle(flags.title as string);
        if (ok !== true) fail(`invalid --title: ${ok}`, `Example: ${prog} init kanban --kind ${kind} --title "Kanban board"`);
    }
    if (flags.icon !== undefined) {
        const ok = validateIcon(flags.icon as string);
        if (ok !== true) fail(`invalid --icon: ${ok}`, `Example: ${prog} init kanban --kind ${kind} --icon 📋`);
    }

    const given = (flags.name as string | undefined) ?? args[0];
    if (flags.name && args[0] && flags.name !== args[0]) fail(`two names given: "${args[0]}" and --name ${flags.name}`, `Usage: ${prog} init [name] --kind ${kind}`);
    const prompted = !given;
    const prompt = ctx.deps.prompt;

    let name: string;
    let description: string | undefined = flags.description as string | undefined;
    let title: string | undefined = flags.title as string | undefined;
    let icon: string | undefined = flags.icon as string | undefined;
    if (given) {
        const valid = validateKindName(given);
        if (valid !== true) fail(`invalid plugin name "${given}": ${valid}`, `Example: ${prog} init kanban --kind ${kind}`);
        name = given;
    } else {
        ctx.requireInteractive(`Pass the name: ${prog} init <name> --kind ${kind} (and optionally --description, --title, --icon, --scope)`);
        name = await prompt.input({ message: `${kind === 'console' ? 'Page id' : 'Plugin id'} (lowercase, e.g. "kanban"):`, validate: validateKindName });
        description ??= await prompt.input({ message: 'Description:', default: defaultDescription(kind, name) });
        title ??= await prompt.input({ message: 'Title (shown in the Console and the store):', default: titleOf(name), validate: validateTitle });
        icon ??= await prompt.input({ message: 'Icon (one emoji):', default: DEFAULT_ICON[kind], validate: validateIcon });
    }
    description ||= defaultDescription(kind, name);
    title ||= titleOf(name);
    icon ||= DEFAULT_ICON[kind];

    let scope = flagScope;
    if (!flagPackage && !flagScope && prompted && ctx.interactive) scope = await askScope(ctx);

    let platforms: ServerPlatform[] = flagPlatforms ?? ['node'];
    if (kind === 'server' && !flagPlatforms && prompted && ctx.interactive) {
        platforms = parsePlatforms(prog, await prompt.select<string>({ message: 'Platforms (the store lists the plugin through its npm package, so Node.js is always generated):', choices: PLATFORM_CHOICES }));
    }

    const packageName = flagPackage ?? (kind === 'console' ? deriveConsolePackageName(prog, name, scope) : deriveServerPackageName(prog, name, scope));
    // the Python and .NET names follow the scope of the npm package, so a --package of one scope keeps all of them in it
    const nameScope = scopeOfPackage(packageName);

    let result: ScaffoldResult;
    let packages: Partial<Record<ServerPlatform, string>> | undefined;
    if (kind === 'console') {
        const answers: ConsoleAnswers = { name, description, packageName, title, icon };
        ctx.info('Creating a Console page project.');
        result = scaffoldConsolePlugin(answers, ctx.cwd);
    } else {
        // each registry's name is derived only when its platform is generated: a scope valid on npm may not be on PyPI or NuGet
        const pythonPackage = platforms.includes('python') ? derivePythonPackageName(prog, name, nameScope) : '';
        const answers: ServerAnswers = {
            name,
            description,
            title,
            icon,
            platforms,
            packageName,
            pythonPackage,
            pythonModule: pythonPackage ? pythonModuleName(pythonPackage) : '',
            dotnetPackage: platforms.includes('dotnet') ? deriveDotnetPackageName(prog, name, nameScope) : '',
        };
        packages = { node: packageName, ...(platforms.includes('python') ? { python: answers.pythonPackage } : {}), ...(platforms.includes('dotnet') ? { dotnet: answers.dotnetPackage } : {}) };
        ctx.info(`Creating a server plugin project (${platforms.join(', ')}).`);
        if (flagPlatforms && !platformFlag?.split(',').map((p) => p.trim().toLowerCase()).includes('node')) {
            ctx.info('Node.js is always generated: the plugin store lists a server plugin through its npm package.');
        }
        result = scaffoldServerPlugin(answers, ctx.cwd);
    }

    ctx.info(`\nScaffolded ${packageName} in ${result.dir}\n`);
    for (const file of result.files) ctx.info(`  created ${file}`);

    const folder = result.dir.slice(ctx.cwd.length).replace(/^[\\/]+/, '') || result.dir;
    const pm = (await ctx.deps.spawn('pnpm', ['--version'])).code === 0 ? 'pnpm' : 'npm';
    if (!flags['no-install']) {
        ctx.info(`\nInstalling dependencies with ${pm}...\n`);
        const install = await ctx.deps.spawn(pm, ['install'], { cwd: result.dir, inherit: !ctx.json && !ctx.quiet });
        if (install.code !== 0) {
            throw new QdError('EINSTALL', `${pm} install failed (exit ${install.code}) in ${result.dir}`, { hint: `Run it yourself: cd ${result.dir} && ${pm} install` });
        }
    }

    const run = pm === 'npm' ? 'npm run' : pm;
    const steps = [`cd ${folder}`];
    if (flags['no-install']) steps.push(`${pm} install`);
    if (kind === 'console') {
        steps.push('Edit your page in src/', `${run} test`, `${run} build  (writes dist/extension.js and dist/extension.css)`);
    } else {
        steps.push('Implement your command in src/', `${run} test`, `${run} build`);
        if (platforms.includes('python')) steps.push('Python: see python/README.md (test, build, upload with twine)');
        if (platforms.includes('dotnet')) steps.push('.NET: see dotnet/README.md (test, pack, push with dotnet nuget)');
    }
    steps.push(`${prog} login  (once: sign in to the plugin store)`, `${prog} publish --dry-run  (checks package.json and the build)`, `${prog} publish  (publishes the npm package and submits it to the plugin store)`);
    if (kind === 'server' && platforms.length > 1) steps.push('Publish the Python and .NET packages with their own tools; the store finds them through "qodalis.platforms" in package.json');
    ctx.info('\nDone!\n\nNext steps:');
    steps.forEach((step, i) => ctx.info(`  ${i + 1}. ${step}`));
    ctx.info(`\n${kind === 'console' ? `Console pages: ${CONSOLE_PLUGINS_URL}` : `Server plugins: ${SERVER_PLUGINS_URL}`}\nPublishing to the plugin store: ${PUBLISHING_GUIDE_URL}`);

    ctx.emit({
        dir: result.dir,
        kind,
        name,
        title,
        icon,
        scope: nameScope ?? null,
        package: packageName,
        ...(packages ? { platforms, packages } : {}),
        monorepo: false,
        files: result.files,
    });
}
