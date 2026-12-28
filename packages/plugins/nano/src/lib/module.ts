import { ICliModule, lazyCommands } from '@qodalis/cli-core';
import { manifest } from './commands.manifest';
import { API_VERSION, LIBRARY_VERSION } from './version';

export const nanoModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-nano',
    version: LIBRARY_VERSION,
    description: 'The text editor',
    processors: lazyCommands(manifest, () => import('./commands')),
};
