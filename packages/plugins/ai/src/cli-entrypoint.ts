import { bootCliModule, ICliModule } from '@qodalis/cli-core';
import { CliAiCommandProcessor } from './lib/processors/cli-ai-command-processor';
import { API_VERSION } from './lib/version';

const module: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-ai',
    dependencies: ['@qodalis/cli-server'],
    processors: [new CliAiCommandProcessor()],
};

bootCliModule(module);
