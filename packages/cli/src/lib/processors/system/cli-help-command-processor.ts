import {
    ICliExecutionContext,
    CliProcessCommand,
    ICliCommandProcessor,
    CliProcessorMetadata,
    CliIcon,
    DefaultLibraryAuthor,
} from '@qodalis/cli-core';
import { lazyBody } from '../lazy-body';
import { LIBRARY_VERSION } from '../../version';
import type { CliHelpRenderer } from './cli-help-renderer';

/** Where the rendering of `help` loads from (replaceable for specs). */
export const helpChunks = {
    renderer: () => import('./cli-help-renderer'),
};

/** The loader of the current `helpChunks.renderer`: a spec that replaces it gets a fresh load, not the cached renderer. */
let source: { of: unknown; body: () => Promise<CliHelpRenderer> } | undefined;
const help = lazyBody(
    {
        get body() {
            const of = helpChunks.renderer;
            if (source?.of !== of) source = { of, body: () => of().then((m) => new m.CliHelpRenderer()) };
            return source.body;
        },
    },
    'the help',
);

const runHelp = help.run('processCommand');
const describeHelp = help.describe('writeDescription');

/**
 * `help`: the metadata is eager, the rendering (long form, module listing, parameter tables) is one lazy chunk loaded
 * on first use. A chunk that cannot load ends the command with an error line and exit code 1; Ctrl+C drops it silently.
 */
export class CliHelpCommandProcessor implements ICliCommandProcessor {
    command = 'help';

    version = LIBRARY_VERSION;

    aliases = ['man'];

    description = 'Displays help for a command';

    acceptsRawInput?: boolean | undefined = true;

    supportsJsonOutput = true;

    examples = ['help --json', 'help data saved --json'];

    parameters = [
        {
            name: 'json',
            description: 'Print the command tree (or one command) as JSON: names, parameters, examples',
            required: false,
            type: 'boolean',
        },
    ];

    author = DefaultLibraryAuthor;

    metadata?: CliProcessorMetadata | undefined = {
        sealed: true,
        icon: CliIcon.Help,
        module: 'shell',
    };

    processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        return runHelp(command, context);
    }

    loadBody: (context: ICliExecutionContext) => Promise<unknown> = help.loadBody;

    writeDescription(context: ICliExecutionContext): void {
        describeHelp(context);
    }
}
