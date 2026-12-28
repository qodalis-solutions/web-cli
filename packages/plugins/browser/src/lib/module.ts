import { ICliModule, lazyCommands } from '@qodalis/cli-core';
import { manifest } from './commands.manifest';
import { API_VERSION, LIBRARY_VERSION } from './version';

export const browserModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-browser',
    version: LIBRARY_VERSION,
    description: 'What the browser does for the terminal: tabs, clipboard, downloads, requests, JavaScript',
    processors: lazyCommands(manifest, () => import('./commands')),
    permissions: [
        {
            name: 'system:eval',
            description: 'Evaluate JavaScript (eval, also requires allowEval)',
        },
    ],
};
