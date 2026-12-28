import { ICliModule, lazyCommands } from '@qodalis/cli-core';
import { manifest } from './commands.manifest';
import { API_VERSION, LIBRARY_VERSION } from './version';

export const htopModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-htop',
    version: LIBRARY_VERSION,
    description: 'The process and service monitor',
    processors: lazyCommands(manifest, () => import('./commands')),
};
