import type { Context } from '../context';
import { QdError } from '../errors';
import type { Parsed } from '../command';
import { normalizeScope, validateFullPackageName } from '../scaffold';
import { scaffoldSiteTheme } from '../scaffold/site-theme';
import { SiteThemeAnswers, deriveSiteThemePackageName, scopeOfPackage, titleOf, validateThemeName } from '../scaffold/names';
import { validateTitle } from './init-project';
import { PUBLISHING_GUIDE_URL, askScope, installDependencies, pickPackageManager, runScript } from './init-shared';

type Flags = Parsed['flags'];

export const SITE_THEMES_URL = 'https://cli.qodalis.com/docs/site-themes';

const fail = (message: string, hint: string): never => {
    throw new QdError('EUSAGE', message, { hint });
};

const validateAuthor = (value: string): true | string => {
    if (!value.trim()) return 'The author is required';
    if (value.length > 80 || /[\r\n]/.test(value)) return 'At most 80 characters, one line';
    return true;
};

/** `qd init --kind site-theme`: validates the flags, asks what is missing in a terminal, scaffolds, installs and prints the next steps. */
export async function initSiteTheme(ctx: Context, flags: Flags, args: string[]): Promise<void> {
    const prog = ctx.prog;
    for (const flag of ['platform', 'template', 'icon', 'processor-name'] as const) {
        if (flags[flag] !== undefined) fail(`--${flag} is not valid for site themes`, flag === 'platform' || flag === 'template' ? `--${flag} is for server plugins: ${prog} init [name] --kind server` : `Usage: ${prog} init [name] --kind site-theme`);
    }
    const scopeFlag = flags.scope as string | undefined;
    const packageFlag = flags.package as string | undefined;
    const flagScope = scopeFlag ? normalizeScope(prog, scopeFlag) : undefined;
    const flagPackage = packageFlag ? validateFullPackageName(prog, packageFlag) : undefined;
    for (const [flag, check] of [['title', validateTitle], ['author', validateAuthor]] as const) {
        if (flags[flag] !== undefined) {
            const ok = check(flags[flag] as string);
            if (ok !== true) fail(`invalid --${flag}: ${ok}`, `Example: ${prog} init harbor --kind site-theme --${flag} "Harbor"`);
        }
    }

    const given = (flags.name as string | undefined) ?? args[0];
    if (flags.name && args[0] && flags.name !== args[0]) fail(`two names given: "${args[0]}" and --name ${flags.name}`, `Usage: ${prog} init [name] --kind site-theme`);
    const prompted = !given;
    const prompt = ctx.deps.prompt;

    let name: string;
    let description = flags.description as string | undefined;
    let title = flags.title as string | undefined;
    let author = flags.author as string | undefined;
    if (given) {
        const valid = validateThemeName(given);
        if (valid !== true) fail(`invalid theme name "${given}": ${valid}`, `Example: ${prog} init harbor --kind site-theme`);
        name = given;
    } else {
        ctx.requireInteractive(`Pass the name: ${prog} init <name> --kind site-theme (and optionally --description, --title, --author, --scope, --with-script)`);
        name = await prompt.input({ message: 'Theme id (lowercase, e.g. "harbor"):', validate: validateThemeName });
        description ??= await prompt.input({ message: 'Description:', default: `A theme for the Qodalis site builder: ${name}` });
        title ??= await prompt.input({ message: 'Name of the theme (shown in the Console and the Plugin store):', default: titleOf(name), validate: validateTitle });
    }
    description ||= `A theme for the Qodalis site builder: ${name}`;
    title ||= titleOf(name);

    let scope = flagScope;
    if (!flagPackage && !flagScope && prompted && ctx.interactive) scope = await askScope(ctx);
    const packageName = flagPackage ?? deriveSiteThemePackageName(prog, name, scope);
    const nameScope = scopeOfPackage(packageName);
    if (!author && prompted && ctx.interactive) author = await prompt.input({ message: 'Author (written to theme.json):', default: nameScope?.slice(1) || name, validate: validateAuthor });
    author ||= nameScope?.slice(1) || name;

    let withScript = flags['with-script'] === true;
    if (flags['with-script'] === undefined && prompted && ctx.interactive) {
        withScript = await prompt.confirm({ message: 'Add a small script (js/theme.js)? A theme with scripts is flagged in the Plugin store.', default: false });
    }

    const answers: SiteThemeAnswers = { name, title, description, author, packageName, withScript };
    ctx.info('Creating a site theme project.');
    const result = scaffoldSiteTheme(answers, ctx.cwd);
    ctx.info(`\nScaffolded ${packageName} in ${result.dir}\n`);
    for (const file of result.files) ctx.info(`  created ${file}`);

    const folder = result.dir.slice(ctx.cwd.length).replace(/^[\\/]+/, '') || result.dir;
    const pm = await pickPackageManager(ctx);
    let installed = false;
    if (!flags['no-install']) installed = await installDependencies(ctx, pm, result.dir);

    const steps = [`cd ${folder}`];
    if (!installed) steps.push(`${pm} install`);
    steps.push(
        `${runScript(pm, 'check')}  (or: ${prog} doctor) validates the theme`,
        'Edit theme.json, css/theme.css and blocks/note.html; replace screenshots/cover.png (1600x1000)',
        `${runScript(pm, 'pack')}  writes ${name}-1.0.0.zip: upload it in the Qodalis Console (Site > Themes)`,
        `${prog} login  (once: sign in to the Plugin store)`,
        `${prog} publish --dry-run  (runs the theme check and the package checks)`,
        `${prog} publish  (checks the theme, publishes the npm package and submits it to the Plugin store)`,
    );
    ctx.info('\nDone!\n\nNext steps:');
    steps.forEach((step, i) => ctx.info(`  ${i + 1}. ${step}`));
    ctx.info(`\nSite themes: ${SITE_THEMES_URL}\nPublishing to the Plugin store: ${PUBLISHING_GUIDE_URL}`);

    ctx.emit({ dir: result.dir, kind: 'site-theme', name, title, scope: nameScope ?? null, package: packageName, author, withScript, monorepo: false, installed, files: result.files });
}
