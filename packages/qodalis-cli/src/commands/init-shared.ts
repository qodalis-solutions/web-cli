import type { Context } from '../context';
import { normalizeScope, npmUserScope } from '../scaffold';

/** The docs page on getting a plugin into the plugin store. */
export const PUBLISHING_GUIDE_URL = 'https://cli.qodalis.com/docs/publishing-plugins';
export const SERVER_PLUGINS_URL = 'https://cli.qodalis.com/docs/server-plugin-commands';
export const CONSOLE_PLUGINS_URL = 'https://cli.qodalis.com/docs/console';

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
