import { ICliModule, lazyCommands } from '@qodalis/cli-core';
import { manifest } from './commands.manifest';
import { API_VERSION, LIBRARY_VERSION } from './version';

export const datetimeModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-datetime',
    version: LIBRARY_VERSION,
    description: 'Dates and times',
    processors: lazyCommands(manifest, () => import('./commands')),
};
