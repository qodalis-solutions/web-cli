import {
    ICliExecutionContext,
    CliProcessCommand,
    ICliCommandProcessor,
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

    private body = lazyBody(() => historyChunks.body(), 'the history command');

    constructor() {
        this.processors?.push({
            command: 'list',
            description: this.description,
            processCommand: this.processCommand.bind(this),
            writeDescription: this.writeDescription.bind(this),
        });

        this.processors?.push({
            command: 'clear',
            description: 'Clears the command history',
            processCommand: async (cmd: CliProcessCommand, context: ICliExecutionContext) => {
                await (await this.body.get(context))?.clear(cmd, context);
            },
            writeDescription: (context: ICliExecutionContext) => this.describe(context, (b) => b.writeClearDescription(context)),
        });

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
            processCommand: async (cmd: CliProcessCommand, context: ICliExecutionContext) => {
                await (await this.body.get(context))?.search(cmd, context);
            },
            writeDescription: (context: ICliExecutionContext) => this.describe(context, (b) => b.writeSearchDescription(context)),
        });
    }

    async processCommand(cmd: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        await (await this.body.get(context))?.list(cmd, context);
    }

    writeDescription(context: ICliExecutionContext): void {
        this.describe(context, (b) => b.writeDescription(context));
    }

    /** Sync by contract: written at once once the chunk is loaded, else when it arrives. */
    private describe(context: ICliExecutionContext, write: (body: Awaited<ReturnType<typeof historyChunks.body>>) => void): void {
        const loaded = this.body.peek();
        if (loaded) write(loaded);
        else void this.body.get(context).then((b) => b && write(b));
    }
}
