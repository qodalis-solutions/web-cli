import type { Context } from '../context';
import { QdError } from '../errors';
import type { Parsed } from '../command';
import { normalizeScope, validateFullPackageName } from '../scaffold';
import { scaffoldConsolePlugin } from '../scaffold/console';
import { scaffoldServerPlugin } from '../scaffold/server';
import { SERVER_TEMPLATE_DEFS } from '../scaffold/server/templates';
import type { ScaffoldResult } from '../scaffold';
import {
    ConsoleAnswers,
    PluginKind,
    ServerAnswers,
    ServerPlatform,
    ServerTemplate,
    SERVER_TEMPLATES,
    deriveConsolePackageName,
    deriveDotnetPackageName,
    derivePythonPackageName,
    deriveServerPackageName,
    parsePlatforms,
    parseTemplate,
    pythonModuleName,
    scopeOfPackage,
    titleOf,
    validateKindName,
} from '../scaffold/names';
import { CONSOLE_PLUGINS_URL, PUBLISHING_GUIDE_URL, SERVER_PLUGINS_URL, askScope, installDependencies, pickPackageManager, runScript } from './init-shared';

type Flags = Parsed['flags'];

const PLATFORM_CHOICES: { value: string; name: string }[] = [
    { value: 'node', name: 'Node.js only' },
    { value: 'node,python', name: 'Node.js and Python' },
    { value: 'node,dotnet', name: 'Node.js and .NET' },
    { value: 'node,python,dotnet', name: 'Node.js, Python and .NET' },
];

const TEMPLATE_CHOICES = SERVER_TEMPLATES.map((id) => ({ value: id, name: SERVER_TEMPLATE_DEFS[id].label, description: SERVER_TEMPLATE_DEFS[id].description }));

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

function defaultDescription(kind: 'console' | 'server', template: ServerTemplate, name: string): string {
    return kind === 'console' ? `Console page for ${name}` : SERVER_TEMPLATE_DEFS[template].defaultDescription(name);
}

const defaultIcon = (kind: 'console' | 'server', template: ServerTemplate): string => (kind === 'console' ? '📄' : SERVER_TEMPLATE_DEFS[template].icon);

/** `qd init --kind console|server`: validates the flags, asks what is missing in a terminal, scaffolds, installs and prints the next steps. */
export async function initProject(ctx: Context, kind: 'console' | 'server', flags: Flags, args: string[]): Promise<void> {
    const prog = ctx.prog;
    for (const flag of ['author', 'with-script'] as const) {
        if (flags[flag] !== undefined) fail(`--${flag} is only valid for site themes (--kind site-theme)`, `Usage: ${prog} init [name] --kind site-theme`);
    }
    if (flags['processor-name'] !== undefined) fail('--processor-name is only valid for web plugins (--kind web)', `Usage: ${prog} init [name] --kind ${kind}`);
    for (const flag of ['platform', 'template'] as const) {
        if (kind === 'console' && flags[flag] !== undefined) fail(`--${flag} is only valid for server plugins (--kind server)`, `Usage: ${prog} init [name] --kind console`);
    }

    const scopeFlag = flags.scope as string | undefined;
    const packageFlag = flags.package as string | undefined;
    const flagScope = scopeFlag ? normalizeScope(prog, scopeFlag) : undefined;
    const flagPackage = packageFlag ? validateFullPackageName(prog, packageFlag) : undefined;
    const platformFlag = flags.platform as string | undefined;
    const flagPlatforms = kind === 'server' && platformFlag !== undefined ? parsePlatforms(prog, platformFlag) : undefined;
    const flagTemplate = kind === 'server' && flags.template !== undefined ? parseTemplate(prog, flags.template as string) : undefined;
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

    // a terminal run without a name asks what the plugin is for first: the answer decides the defaults below
    let template: ServerTemplate = flagTemplate ?? 'command';
    if (kind === 'server' && !flagTemplate && prompted && ctx.interactive) {
        template = await prompt.select<ServerTemplate>({ message: 'What does the plugin do?', choices: TEMPLATE_CHOICES });
    }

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
        description ??= await prompt.input({ message: 'Description:', default: defaultDescription(kind, template, name) });
        title ??= await prompt.input({ message: 'Title (shown in the Console and the store):', default: titleOf(name), validate: validateTitle });
        icon ??= await prompt.input({ message: 'Icon (one emoji):', default: defaultIcon(kind, template), validate: validateIcon });
    }
    description ||= defaultDescription(kind, template, name);
    title ||= titleOf(name);
    icon ||= defaultIcon(kind, template);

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
            template,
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
        ctx.info(template === 'command' ? `Creating a server plugin project (${platforms.join(', ')}).` : `Creating a server plugin project from the ${template} template (${platforms.join(', ')}).`);
        if (flagPlatforms && !platformFlag?.split(',').map((p) => p.trim().toLowerCase()).includes('node')) {
            ctx.info('Node.js is always generated: the plugin store lists a server plugin through its npm package.');
        }
        result = scaffoldServerPlugin(answers, ctx.cwd);
    }

    ctx.info(`\nScaffolded ${packageName} in ${result.dir}\n`);
    for (const file of result.files) ctx.info(`  created ${file}`);

    const folder = result.dir.slice(ctx.cwd.length).replace(/^[\\/]+/, '') || result.dir;
    const pm = await pickPackageManager(ctx);
    let installed = false;
    if (!flags['no-install']) installed = await installDependencies(ctx, pm, result.dir);

    const steps = [`cd ${folder}`];
    if (!installed) steps.push(`${pm} install`);
    if (kind === 'console') {
        steps.push('Edit your page in src/', runScript(pm, 'test'), `${runScript(pm, 'build')}  (writes dist/extension.js and dist/extension.css)`);
    } else {
        steps.push(template === 'cache-store' ? `Talk to your backend where the code says BACKEND: in src/${name}-store.ts` : 'Implement your command in src/', runScript(pm, 'test'), runScript(pm, 'build'));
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
        ...(packages ? { template, platforms, packages } : {}),
        monorepo: false,
        installed,
        files: result.files,
    });
}
