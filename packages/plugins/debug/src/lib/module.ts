import { ICliModule, lazyCommands } from '@qodalis/cli-core';
import { manifest } from './commands.manifest';
import { API_VERSION, LIBRARY_VERSION } from './version';

export const debugModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-debug',
    version: LIBRARY_VERSION,
    description: 'Look inside the CLI and report a problem',
    processors: lazyCommands(manifest, () => import('./commands')),
    permissions: [
        {
            name: 'system:events',
            description: 'Emit events on the event bus (events emit)',
        },
    ],
};
