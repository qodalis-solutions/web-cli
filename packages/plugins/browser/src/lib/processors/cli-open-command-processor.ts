import {
    CliForegroundColor,
    CliProcessCommand,
    CliProcessorMetadata,
    DefaultLibraryAuthor,
    ICliCommandProcessor,
    ICliExecutionContext,
    joinShellWords,
} from '@qodalis/cli-core';
import { LIBRARY_VERSION } from '../version';

export class CliOpenCommandProcessor implements ICliCommandProcessor {
    command = 'open';

    version = LIBRARY_VERSION;

    description = 'Open a URL in a new browser tab';

    author = DefaultLibraryAuthor;

    acceptsRawInput = true;

    valueRequired = true;

    metadata?: CliProcessorMetadata = {
        icon: '🌐',
        module: 'browser',
    };

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        let url = joinShellWords(command.value ?? '');

        if (!url.startsWith('http://') && !url.startsWith('https://')) {
            url = 'https://' + url;
        }

        try {
            new URL(url);
        } catch {
            context.writer.writeError(`Invalid URL: ${url}`);
            context.process.exit(-1);
            return;
        }

        const opened = window.open(url, '_blank');

        if (opened) {
            context.writer.writeSuccess(
                `Opened ${context.writer.wrapInColor(url, CliForegroundColor.Blue)}`,
            );
        } else {
            context.writer.writeError(
                'Failed to open URL. Pop-ups may be blocked by the browser.',
            );
            context.process.exit(-1);
        }
    }

    writeDescription(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;
        writer.writeln(t.t('cli.open.long_description', 'Open a URL in a new browser tab'));
        writer.writeln(
            t.t('cli.open.auto_https', 'Automatically adds https:// if no protocol is specified'),
        );
        writer.writeln();
        writer.writeln(`📋 ${t.t('cli.common.usage', 'Usage:')}`);
        writer.writeln(
            `  ${writer.wrapInColor('open <url>', CliForegroundColor.Cyan)}`,
        );
        writer.writeln();
        writer.writeln(`📝 ${t.t('cli.common.examples', 'Examples:')}`);
        writer.writeln(
            `  open google.com                  ${writer.wrapInColor('# Opens https://google.com', CliForegroundColor.Green)}`,
        );
        writer.writeln(
            `  open https://github.com          ${writer.wrapInColor('# Opens GitHub', CliForegroundColor.Green)}`,
        );
    }
}
