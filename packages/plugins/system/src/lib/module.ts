import { ICliExecutionContext, ICliModule, lazyCommands } from '@qodalis/cli-core';
import { manifest } from './commands.manifest';
import { API_VERSION, LIBRARY_VERSION } from './version';

/**
 * Starts the daemon `uptime` reads. It runs at boot, not when the command is first used: the uptime
 * is the age of the terminal, and `services list` shows the daemon from the start.
 */
async function startUptimeTracker(context: ICliExecutionContext): Promise<void> {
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
