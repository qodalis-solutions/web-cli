import { ICliExecutionContext, ICliHistoryRedactors_TOKEN, ICliModule, lazyCommands } from '@qodalis/cli-core';
import { manifest } from './commands.manifest';
import { API_VERSION, LIBRARY_VERSION } from './version';

/**
 * A quoted string (kept as it is) or a secret flag with its value (`--token x`, `--password="a b"`, `--api_key=k`).
 * A quote opens only at a word boundary (start, whitespace or `=` before it): the apostrophe of `Bob's` opens nothing.
 */
const SECRET_FLAG =
    /(?:^|[\s=])(?:"(?:[^"\\]|\\.)*"|'[^']*')|(--(?:token|password|secret|api[-_]?key)(?:=|\s+))(?:"(?:[^"\\]|\\.)*"|'[^']*'|(?!--)\S+)/gi;

const redactors = new WeakMap<ICliExecutionContext, (() => void) | undefined>();

/**
 * Starts the daemon `uptime` reads. It runs at boot, not when the command is first used: the uptime
 * is the age of the terminal, and `services list` shows the daemon from the start.
 */
async function startUptimeTracker(context: ICliExecutionContext): Promise<void> {
    // The history keeps no value of a flag that looks like a secret (`--password x`, `--api-key=x`).
    // Only entries added from now on are redacted; history saved earlier keeps what it has. Text inside
    // quotes is left alone unless it is the flag's value (`git commit -m "--password is required"`).
    redactors.set(
        context,
        context.services?.get(ICliHistoryRedactors_TOKEN)?.register((command) =>
            command.replace(SECRET_FLAG, (match, flag) => (flag ? `${flag}***` : match)),
        ),
    );
    try {
        context.backgroundServices.register({
            name: 'uptime-tracker',
            description: 'Tracks terminal session uptime',
            type: 'daemon',
            onStart: async (ctx) => {
                ctx.log('Uptime tracking started');
                // Keep the daemon alive by waiting on the abort signal
                await new Promise<void>((resolve) => {
                    ctx.signal.addEventListener('abort', () => resolve(), { once: true });
                });
                ctx.log('Uptime tracking stopped');
            },
        });
    } catch {
        // Already registered (the registry cannot unregister: it is still there after the module was removed and added again)
    }
    try {
        await context.backgroundServices.start('uptime-tracker');
    } catch {
        // Already running or failed
    }
}

/** Stops the daemon with the module, so removing the package (`pkg remove system`) leaves nothing running. */
async function stopUptimeTracker(context: ICliExecutionContext): Promise<void> {
    redactors.get(context)?.();
    try {
        await context.backgroundServices.stop('uptime-tracker');
    } catch {
        // Not running
    }
}

export const systemModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-system',
    version: LIBRARY_VERSION,
    description: 'Processes and information about this terminal',
    onInit: startUptimeTracker,
    onDestroy: stopUptimeTracker,
    processors: lazyCommands(manifest, () => import('./commands')),
    permissions: [
        {
            name: 'system:services',
            description: 'Start and stop background services',
        },
    ],
};
