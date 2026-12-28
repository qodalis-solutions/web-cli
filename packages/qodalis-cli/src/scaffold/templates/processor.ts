import { tsString } from './escape';
import { TemplateVars } from './types';

export function processorTemplate(vars: TemplateVars): string {
    return `import {
    CliCommandCategory,
    CliProcessCommand,
    CliProcessorMetadata,
    DefaultLibraryAuthor,
    ICliCommandProcessor,
    ICliExecutionContext,
} from '@qodalis/cli-core';
import { LIBRARY_VERSION } from '../version';

export class Cli${vars.processorName}CommandProcessor implements ICliCommandProcessor {
    command = '${vars.name}';

    description = ${tsString(vars.description)};

    author = DefaultLibraryAuthor;

    version = LIBRARY_VERSION;

    processors?: ICliCommandProcessor[] | undefined = [];

    // The help category: shell, settings, files, text, network, encoding, generators, datetime, browser, system,
    // server, productivity or games
    metadata: CliProcessorMetadata = {
        module: 'productivity' satisfies CliCommandCategory,
    };

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        await context.executor.showHelp(command, context);
    }

    writeDescription(context: ICliExecutionContext): void {
        context.writer.writeln(this.description!);
    }
}
`;
}
