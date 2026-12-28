import { bootCliModule, ICliModule } from '@qodalis/cli-core';
import { CliDataExplorerCommandProcessor } from './lib';
import { API_VERSION } from './lib/version';

const module: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-data-explorer',
    dependencies: ['@qodalis/cli-server'],
    processors: [new CliDataExplorerCommandProcessor()],
};

bootCliModule(module);
