import {
    bootCliModule,
    ICliModule,
    ICliCompletionProvider_TOKEN,
} from '@qodalis/cli-core';
import { CliTodoCommandProcessor } from './lib/processors/cli-todo-command-processor';
import { CliTodoIdCompletionProvider } from './lib/completion/cli-todo-id-completion-provider';
import { CliTodoServerExtensionProcessor } from './lib/processors/cli-todo-server-processors';
import { API_VERSION } from './lib/version';

const todoProcessor = new CliTodoCommandProcessor();
const completionProvider = new CliTodoIdCompletionProvider(todoProcessor);

const module: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-todo',
    processors: [todoProcessor, new CliTodoServerExtensionProcessor(todoProcessor)],
    services: [
        {
            provide: ICliCompletionProvider_TOKEN,
            useValue: completionProvider,
            multi: true,
        },
    ],
    async onInit(context) {
        completionProvider.setServices(context.services);
    },
};

bootCliModule(module);
