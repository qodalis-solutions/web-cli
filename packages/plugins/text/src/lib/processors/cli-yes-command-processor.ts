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

export class CliYesCommandProcessor implements ICliCommandProcessor {
    command = 'yes';

    version = LIBRARY_VERSION;

    description = 'Output a string repeatedly';

    author = DefaultLibraryAuthor;

    acceptsRawInput = true;

    metadata?: CliProcessorMetadata = {
        icon: '✅',
        module: 'shell',
    };

    parameters = [
        {
            name: 'count',
            aliases: ['n'],
            description: 'Number of repetitions (default: 20)',
            type: 'number' as const,
            required: false,
        },
    ];

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const text = joinShellWords(command.value ?? '') || 'y';
        const count = Math.min(
            parseInt(command.args['count'] || command.args['n']) || 20,
            1000,
        );

        for (let i = 0; i < count; i++) {
            context.writer.writeln(text);
        }
    }

    writeDescription(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;
        writer.writeln(t.t('cli.yes.long_description', 'Output a string repeatedly'));
        writer.writeln();
        writer.writeln(`📋 ${t.t('cli.common.usage', 'Usage:')}`);
        writer.writeln(
            `  ${writer.wrapInColor('yes [text] [--count=N]', CliForegroundColor.Cyan)}`,
        );
        writer.writeln();
        writer.writeln(`📝 ${t.t('cli.common.examples', 'Examples:')}`);
        writer.writeln(
            `  yes                              ${writer.wrapInColor('# Outputs "y" 20 times', CliForegroundColor.Green)}`,
        );
        writer.writeln(
            `  yes hello --count=5              ${writer.wrapInColor('# Outputs "hello" 5 times', CliForegroundColor.Green)}`,
        );
    }
}
