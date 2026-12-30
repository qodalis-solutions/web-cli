/*
 * Public API Surface of ai
 */

export * from './lib/processors/cli-ai-command-processor';
export * from './lib/services/ai-client';
export * from './lib/services/sse';
export * from './lib/version';

import { ICliModule } from '@qodalis/cli-core';
import { CliAiCommandProcessor } from './lib/processors/cli-ai-command-processor';
import { API_VERSION } from './lib/version';

export const aiModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-ai',
    dependencies: ['@qodalis/cli-server'],
    processors: [new CliAiCommandProcessor()],
};
