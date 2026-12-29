import type { Context } from '../context';
import { normalizeScope, npmUserScope } from '../scaffold';

/** The docs page on getting a plugin into the plugin store. */
export const PUBLISHING_GUIDE_URL = 'https://cli.qodalis.com/docs/publishing-plugins';
export const SERVER_PLUGINS_URL = 'https://cli.qodalis.com/docs/server-plugin-commands';
export const CONSOLE_PLUGINS_URL = 'https://console.qodalis.com/docs/console';

/** Asks for the npm scope, offering the one from `npm whoami`; empty, "-" or "none" means unscoped. */
export async function askScope(ctx: Context): Promise<string | undefined> {
    const suggested = await npmUserScope((command, args, options) => ctx.deps.spawn(command, args, options));
    const answer = (
        await ctx.deps.prompt.input({
            message: `npm scope (optional, e.g. @acme${suggested ? '; "-" for none' : ''}):`,
            default: suggested,
            validate: (value) => {
                if (isNoScope(value)) return true;
                try {
                    normalizeScope(ctx.prog, value.trim());
                    return true;
                } catch (e) {
                    return (e as Error).message;
                }
            },
        })
    ).trim();
    return isNoScope(answer) ? undefined : normalizeScope(ctx.prog, answer);
}

const isNoScope = (value: string): boolean => ['', '-', 'none'].includes(value.trim().toLowerCase());

/** The package manager a generated project uses: pnpm when it answers `--version`, else npm. */
export async function pickPackageManager(ctx: Context): Promise<'pnpm' | 'npm'> {
    return (await ctx.deps.spawn('pnpm', ['--version'])).code === 0 ? 'pnpm' : 'npm';
}

/** How the package manager runs a package.json script: `pnpm build`, `npm run build`. */
export const runScript = (pm: 'pnpm' | 'npm', script: string): string => (pm === 'npm' ? `npm run ${script}` : `pnpm ${script}`);

/**
 * Installs the dependencies of a freshly generated project. The project exists whatever happens, so a failed install is
 * a warning that names the command to run, never a failed init. Returns whether the install succeeded.
 */
export async function installDependencies(ctx: Context, pm: 'pnpm' | 'npm', dir: string): Promise<boolean> {
    ctx.info(`\nInstalling dependencies with ${pm}...\n`);
    const install = await ctx.deps.spawn(pm, ['install'], { cwd: dir, inherit: !ctx.json && !ctx.quiet });
    if (install.code === 0) return true;
    ctx.warn(`${pm} install failed (exit ${install.code}); the project was created. Run it yourself: cd ${dir} && ${pm} install`);
    return false;
}
