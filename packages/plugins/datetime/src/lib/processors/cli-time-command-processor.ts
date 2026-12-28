import {
    CliForegroundColor,
    CliIcon,
    CliProcessCommand,
    CliProcessorMetadata,
    DefaultLibraryAuthor,
    ICliCommandProcessor,
    ICliExecutionContext,
} from '@qodalis/cli-core';
import { LIBRARY_VERSION } from '../version';

function showTime(context: ICliExecutionContext): void {
    const now = new Date();

    const localTime = now.toLocaleString();
    const utcTime = now.toUTCString();

    context.writer.writeSuccess(
        `🕒 Local Time: ${context.writer.wrapInColor(localTime, CliForegroundColor.White)}`,
    );
    context.writer.writeSuccess(
        `🌐 UTC Time: ${context.writer.wrapInColor(utcTime, CliForegroundColor.White)}`,
    );

    context.process.output(now);
}

export class CliTimeCommandProcessor implements ICliCommandProcessor {
    command = 'time';

    aliases = ['date'];

    description = 'Display the current local and UTC time';

    author = DefaultLibraryAuthor;

    version = LIBRARY_VERSION;

    processors?: ICliCommandProcessor[] | undefined = [];

    metadata?: CliProcessorMetadata | undefined = {
        sealed: true,
        module: 'datetime',
        icon: CliIcon.Timer,
    };

    constructor() {
        this.processors = [
            {
                command: 'now',
                description: 'Display the current time',
                processCommand: async (_command, context) => showTime(context),
            },
        ];
    }

    async processCommand(
        _command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        showTime(context);
    }

    writeDescription(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;
        writer.writeln(t.t('cli.time.long_description', 'Display the current local and UTC time'));
        writer.writeln();
        writer.writeln(`📋 ${t.t('cli.common.usage', 'Usage:')}`);
        writer.writeln(
            `  ${writer.wrapInColor('time', CliForegroundColor.Cyan)}                  🕒 ${t.t('cli.time.show_current', 'Show current local and UTC time')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('time now', CliForegroundColor.Cyan)}              🕒 ${t.t('cli.time.show_current', 'Show current local and UTC time')}`,
        );
    }
}
