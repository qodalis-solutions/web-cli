import {
    ICliExecutionContext,
    CliProcessCommand,
    ICliCommandProcessor,
    CliProcessorMetadata,
    CliIcon,
    DefaultLibraryAuthor,
} from '@qodalis/cli-core';
import type { CliHelpRenderer } from './cli-help-renderer';
import { LIBRARY_VERSION } from '../../version';

/** Where the rendering of `help` loads from (replaceable for specs). */
export const helpChunks = {
    renderer: () => import('./cli-help-renderer'),
};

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

    private loaded?: CliHelpRenderer;

    private async renderer(context: ICliExecutionContext): Promise<CliHelpRenderer | undefined> {
        if (this.loaded) return this.loaded;
        try {
            const { CliHelpRenderer } = await helpChunks.renderer();
            if (context.signal?.aborted) return undefined;
            return (this.loaded = new CliHelpRenderer());
        } catch (e) {
            if (!context.signal?.aborted) {
                const message = e instanceof Error ? e.message : String(e);
                context.spinner?.hide();
                context.writer.writeError(`Could not load the help: ${message}. Run the command again.`);
                context.process.exit(1, { silent: true });
            }
            return undefined;
        }
    }

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        await (await this.renderer(context))?.processCommand(command, context);
    }

    /** Sync by contract: written at once once the chunk is loaded (it is, whenever `help` ran), else when it arrives. */
    writeDescription(context: ICliExecutionContext): void {
        if (this.loaded) this.loaded.writeDescription(context);
        else void this.renderer(context).then((r) => r?.writeDescription(context));
    }
}
