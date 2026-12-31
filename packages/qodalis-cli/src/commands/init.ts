import { CommandSpec } from '../command';
import { QdError } from '../errors';
import { PluginKind } from '../scaffold/names';
import { PUBLISHING_GUIDE_URL, askScope, installDependencies, pickPackageManager, runScript } from './init-shared';
import { initProject } from './init-project';
import { initSiteTheme } from './init-site-theme';
import { PluginAnswers, derivePackageName, detectMonorepo, normalizeScope, npmUserScope, promptForPluginInfo, scaffoldPlugin, toPascalCase, validateFullPackageName, validatePluginName, validateProcessorName } from '../scaffold';

export { PUBLISHING_GUIDE_URL, CONSOLE_PLUGINS_URL, SERVER_PLUGINS_URL } from './init-shared';

const KIND_CHOICES: { value: PluginKind; name: string; description: string }[] = [
    { value: 'web', name: 'Web terminal command', description: 'A command for the CLI in the browser: processor, module and a bundle for "pkg add"' },
    { value: 'console', name: 'Console page', description: 'A page for the Qodalis Console (the servers\' admin UI), built with @qodalis/console-kit' },
    { value: 'server', name: 'Server plugin', description: 'Commands that run on a CLI server: Node.js, and optionally Python and .NET' },
    { value: 'site-theme', name: 'Site theme', description: 'A theme for the Qodalis site builder: tokens, own blocks, header, footer and ready pages, checked by the site engine' },
];

export const initCommand: CommandSpec = {
    name: 'init',
    aliases: ['create'],
    group: 'Start',
    summary: 'Create a new plugin project (web command, Console page or server plugin)',
    usage: 'init [name] [--kind web|console|server|site-theme] [--scope <scope>] [--package <name>] [--platform <list>] [--template <name>] [--description <text>] [--author <name>] [--with-script] [--no-install]',
    description:
        'Scaffolds a Qodalis plugin of one of four kinds (--kind): "web" (default), a CLI command with its module, a browser bundle for "pkg add" and the build setup;\n' +
        '"console", a page for the Qodalis Console built with @qodalis/console-kit (dist/extension.js + extension.css); "server", a plugin for the CLI servers: a Node.js package (always, the plugin store lists a server plugin through it) and, with --platform, a Python and a .NET one in python/ and dotnet/ next to it.\n' +
        'A server plugin has a template (--template, server only): "command" (default) adds a command; "cache-store" provides the server\'s cache store, an in-memory store behind the real contract with the places for your backend marked BACKEND:, its settings, entry, tests and README, for Node.js and, with --platform, Python and .NET.\n' +
        '"site-theme" is a theme for the Qodalis site builder: theme.json, one own block with its template, CSS, a header, a footer and a ready page, a cover placeholder and a README; it passes the site engine\'s "theme check" as generated (the package is @<scope>/site-theme-<name>, unscoped <name>-qodalis-site-theme; --with-script adds a small script; --author sets the author in theme.json).\n' +
        'Without --kind and without a name (in a terminal) it asks which kind first. Console pages are @<scope>/console-<name> (unscoped: <name>-qodalis-console), server plugins @<scope>/server-plugin-<name> (unscoped: <name>-qodalis-server-plugin), PyPI <scope>-qodalis-<name>, NuGet <Scope>.Qodalis.<Name>; reserved names (@qodalis/*, qodalis-server*, Qodalis.Server*) are never produced.\n' +
        'Inside the web-cli monorepo the plugin goes under packages/plugins as @qodalis/cli-<name>; anywhere else into ./qodalis-cli-<name>.\n' +
        'Outside the monorepo the package never uses the reserved @qodalis scope: it is @<scope>/cli-<name> with --scope (or the scope you give when asked), --package sets the whole name, and without either it is <name>-qodalis-plugin.\n' +
        'Without a name (and in a terminal) it asks for the name, description, processor class and npm scope (default: your npm user from "npm whoami"; "-" for none). Runs with a name, in CI or without a terminal never ask and never call npm.',
    flags: [
        { name: 'kind', type: 'string', valueName: 'kind', description: 'web (a CLI command, the default), console (a Console page), server (a server plugin) or site-theme (a theme for the site builder)', default: 'web', choices: ['web', 'console', 'server', 'site-theme'] },
        { name: 'name', short: 'n', type: 'string', valueName: 'name', description: 'Plugin name, lowercase (web: the command, package <scope>/cli-<name>; console: the page id; server: the plugin id)' },
        { name: 'scope', type: 'string', valueName: 'scope', description: 'npm scope of the package, with or without @ (not @qodalis, which is reserved); not valid inside the web-cli monorepo' },
        { name: 'package', type: 'string', valueName: 'name', description: 'The full npm package name (e.g. @acme/cli-weather); wins over --scope; not valid inside the web-cli monorepo' },
        { name: 'description', short: 'd', type: 'string', valueName: 'text', description: 'Package description' },
        { name: 'processor-name', short: 'p', type: 'string', valueName: 'Name', description: 'Processor class name in PascalCase (Cli<Name>CommandProcessor); web plugins only' },
        { name: 'platform', type: 'string', valueName: 'list', repeatable: true, description: 'Server plugins: the platforms to generate, node, python, dotnet (repeat the flag or comma-separate; node is always generated, default node)' },
        { name: 'template', type: 'string', valueName: 'name', description: 'Server plugins: what the plugin is for, command (a command, the default) or cache-store (the server\'s cache store, in memory behind the real contract, with the places for your backend marked)', default: 'command', choices: ['command', 'cache-store'] },
        { name: 'title', type: 'string', valueName: 'text', description: 'Console pages and server plugins: the title shown in the Console and the store (default: the name)' },
        { name: 'icon', type: 'string', valueName: 'emoji', description: 'Console pages and server plugins: one emoji for the Console menu and the store' },
        { name: 'author', type: 'string', valueName: 'name', description: 'Site themes: the author written to theme.json (default: the scope, else the theme name)' },
        { name: 'with-script', type: 'boolean', description: 'Site themes: add a small script (js/theme.js); a theme with scripts is flagged in the Plugin store' },
        { name: 'no-install', type: 'boolean', description: 'Do not install dependencies after scaffolding (standalone projects)' },
    ],
    args: [{ name: 'name', description: 'Plugin name (same as --name)' }],
    examples: [
        '{prog} init weather',
        '{prog} init weather --scope acme',
        '{prog} init weather --package @acme/cli-weather --no-install',
        '{prog} init --name weather --description "Weather forecasts" --processor-name Weather',
        '{prog} init weather --no-install --json',
        '{prog} init kanban --kind console --scope acme',
        '{prog} init kanban --kind server --platform node,python,dotnet --scope acme',
        '{prog} init my-cache --kind server --template cache-store --platform node,python,dotnet --scope acme',
        '{prog} init harbor --kind site-theme --scope acme --description "A calm theme for studios"',
    ],
    npmEquivalent: 'npm init',
    docs: 'qd/quick-start',
    async run(ctx, { flags, args }) {
        let kind = (flags.kind as PluginKind | undefined) ?? 'web';
        if (flags.kind === undefined && !flags.name && args.length === 0) {
            // no kind and no name: ask which kind first (a terminal only; otherwise the default web plugin asks nothing and fails below as before)
            if (ctx.interactive) kind = await ctx.deps.prompt.select<PluginKind>({ message: 'What do you want to build?', choices: KIND_CHOICES });
        }
        if (kind === 'site-theme') return initSiteTheme(ctx, flags, args);
        if (kind !== 'web') return initProject(ctx, kind, flags, args);
        for (const flag of ['author', 'with-script'] as const) {
            if (flags[flag] !== undefined) throw new QdError('EUSAGE', `--${flag} is only valid with --kind site-theme`, { hint: `Usage: ${ctx.prog} init [name] --kind site-theme` });
        }
        for (const flag of ['platform', 'template', 'title', 'icon'] as const) {
            const serverOnly = flag === 'platform' || flag === 'template';
            if (flags[flag] !== undefined) throw new QdError('EUSAGE', `--${flag} is only valid with --kind ${serverOnly ? 'server' : 'console or server'}`, { hint: `Usage: ${ctx.prog} init [name] --kind ${serverOnly ? 'server' : 'console'}` });
        }

        const monorepo = detectMonorepo(ctx.cwd);
        const scopeFlag = flags.scope as string | undefined;
        const packageFlag = flags.package as string | undefined;
        if (monorepo && (scopeFlag || packageFlag)) {
            throw new QdError('EUSAGE', `--${packageFlag ? 'package' : 'scope'} is not valid inside the web-cli monorepo: plugins there are always @qodalis/cli-<name>`, {
                hint: `Run it outside the monorepo, or drop the flag: ${ctx.prog} init ${args[0] ?? '<name>'}`,
            });
        }
        // Validate the flags before any question is asked
        const flagScope = scopeFlag ? normalizeScope(ctx.prog, scopeFlag) : undefined;
        const flagPackage = packageFlag ? validateFullPackageName(ctx.prog, packageFlag) : undefined;

        const given = (flags.name as string | undefined) ?? args[0];
        if (flags.name && args[0] && flags.name !== args[0]) {
            throw new QdError('EUSAGE', `two names given: "${args[0]}" and --name ${flags.name}`, { hint: `Usage: ${ctx.prog} init [name]` });
        }

        let answers: PluginAnswers;
        const prompted = !given;
        if (given) {
            const valid = validatePluginName(given);
            if (valid !== true) throw new QdError('EUSAGE', `invalid plugin name "${given}": ${valid}`, { hint: `Example: ${ctx.prog} init weather` });
            const processorFlag = flags['processor-name'] as string | undefined;
            if (processorFlag !== undefined) {
                const okName = validateProcessorName(processorFlag);
                if (okName !== true) throw new QdError('EUSAGE', `invalid --processor-name "${processorFlag}": ${okName}`, { hint: `Example: ${ctx.prog} init ${given} --processor-name Weather` });
            }
            answers = {
                name: given,
                description: (flags.description as string | undefined) || `CLI extension for ${given}`,
                processorName: processorFlag || toPascalCase(given),
            };
            const derived = validateProcessorName(answers.processorName);
            if (derived !== true) {
                throw new QdError('EUSAGE', `the processor class name "${answers.processorName}" derived from "${given}" is not valid: ${derived}`, { hint: `Pass one: ${ctx.prog} init ${given} --processor-name Weather` });
            }
        } else {
            ctx.requireInteractive(`Pass the name: ${ctx.prog} init <name> (and optionally --description, --processor-name)`);
            answers = await promptForPluginInfo(ctx.deps.prompt);
            const okName = validateProcessorName(answers.processorName);
            if (okName !== true) throw new QdError('EUSAGE', `invalid processor class name "${answers.processorName}": ${okName}`, { hint: `Example: ${ctx.prog} init --processor-name Weather` });
        }

        let scope = flagScope;
        if (!monorepo && !flagPackage && !flagScope && prompted && ctx.interactive) {
            scope = await askScope(ctx);
        }
        const packageName = monorepo ? `@qodalis/cli-${answers.name}` : (flagPackage ?? derivePackageName(ctx.prog, answers.name, scope));
        answers.packageName = packageName;
        const scopeOut = monorepo ? '@qodalis' : (packageName.startsWith('@') ? packageName.slice(0, packageName.indexOf('/')) : null);

        if (monorepo) {
            ctx.info(`Detected web-cli monorepo at: ${monorepo.root}`);
            ctx.info('The plugin will be created inside the monorepo.');
        } else {
            ctx.info('Creating a standalone plugin project.');
        }

        const result = scaffoldPlugin(answers, monorepo, ctx.cwd);
        ctx.info(`\nScaffolded ${packageName} in ${result.dir}\n`);
        for (const file of result.files) ctx.info(`  created ${file}`);
        for (const file of result.updated) ctx.info(`  updated ${file}`);

        let pm: 'pnpm' | 'npm' = 'npm';
        let installed = false;
        if (!monorepo) {
            pm = await pickPackageManager(ctx);
            if (!flags['no-install']) installed = await installDependencies(ctx, pm, result.dir);
        }

        const folder = monorepo ? result.dir : `qodalis-cli-${answers.name}`;
        const steps = [`cd ${folder}`];
        if (!monorepo && !installed) steps.push(`${pm} install`);
        steps.push('Implement your command in src/lib/processors/');
        if (monorepo) {
            steps.push(`pnpm nx build ${answers.name}`, `pnpm nx test ${answers.name}`);
        } else {
            steps.push(runScript(pm, 'build'), `${ctx.prog} login  (once: sign in to the plugin store)`, `${ctx.prog} publish  (publishes to npm and submits it to the plugin store)`);
        }
        ctx.info('\nDone!\n\nNext steps:');
        steps.forEach((step, i) => ctx.info(`  ${i + 1}. ${step}`));
        ctx.info(`\nPublishing to the plugin store: ${PUBLISHING_GUIDE_URL}`);

        ctx.emit({ dir: result.dir, name: answers.name, scope: scopeOut, package: packageName, monorepo: monorepo !== null, installed, files: result.files });
    },
};
