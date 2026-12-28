import { ICliModule, lazyCommands } from '@qodalis/cli-core';
import { manifest } from './commands.manifest';
import { API_VERSION, LIBRARY_VERSION } from './version';

export const convertModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-convert',
    version: LIBRARY_VERSION,
    description: 'Units and colors',
    processors: lazyCommands(manifest, () => import('./commands')),
};
