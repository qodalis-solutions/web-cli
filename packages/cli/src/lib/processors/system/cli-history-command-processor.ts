import {
    ICliCommandProcessor,
    ICliExecutionContext,
    CliProcessCommand,
    ICliCommandAuthor,
    CliProcessorMetadata,
    CliIcon,
    ICliCommandParameterDescriptor,
} from '@qodalis/cli-core';

import { DefaultLibraryAuthor } from '@qodalis/cli-core';
import { LIBRARY_VERSION } from '../../version';
import { lazyBody } from '../lazy-body';

/** Where the code of `history` loads from (replaceable for specs). */
export const historyChunks = {
    body: () => import('./cli-history-body').then((m) => m.historyBody),
};

const history = lazyBody(historyChunks, 'the history command');
const runList = history.run('list');
const describeList = history.describe('writeDescription');

/** `history`: the metadata is eager, the code is one lazy chunk loaded on first use (see `lazyBody`). */
export class CliHistoryCommandProcessor implements ICliCommandProcessor {
    command = 'history';

    version = LIBRARY_VERSION;

    aliases = ['hist'];

    description?: string | undefined =
        'Prints the command history of the current session';

    processors?: ICliCommandProcessor[] | undefined = [];

    author?: ICliCommandAuthor | undefined = DefaultLibraryAuthor;

    metadata?: CliProcessorMetadata | undefined = {
        sealed: true,
        icon: CliIcon.Code,
        module: 'shell',
    };

    loadBody: (context: ICliExecutionContext) => Promise<unknown> = history.loadBody;

    constructor() {
        this.processors?.push({
            command: 'list',
            description: this.description,
            processCommand: (command, context) => this.processCommand(command, context),
            writeDescription: (context) => this.writeDescription(context),
            loadBody: history.loadBody,
        } as ICliCommandProcessor);

        this.processors?.push({
            command: 'clear',
            description: 'Clears the command history',
            processCommand: history.run('clear'),
            writeDescription: history.describe('writeClearDescription'),
            loadBody: history.loadBody,
        } as ICliCommandProcessor);

        const searchParameters: ICliCommandParameterDescriptor[] = [
            {
                name: 'n',
                description: 'Maximum number of results to show',
                required: false,
                type: 'number',
            },
        ];

        this.processors?.push({
            command: 'search',
            description: 'Search command history for a pattern',
            parameters: searchParameters,
            acceptsRawInput: true,
            processCommand: history.run('search'),
            writeDescription: history.describe('writeSearchDescription'),
            loadBody: history.loadBody,
        } as ICliCommandProcessor);
    }

    processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        return runList(command, context);
    }

    writeDescription(context: ICliExecutionContext): void {
        describeList(context);
    }
}
