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

export class CliSleepCommandProcessor implements ICliCommandProcessor {
    command = 'sleep';

    version = LIBRARY_VERSION;

    aliases = ['wait'];

    description?: string | undefined = 'Sleep for a specified amount of time';

    author = DefaultLibraryAuthor;

    metadata?: CliProcessorMetadata | undefined = {
        sealed: true,
        module: 'shell',
        icon: CliIcon.Timer,
    };

    valueRequired?: boolean | undefined = true;

    constructor() {}

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ) {
        const { writer, onAbort } = context;
        const time = parseInt(command.positionals?.[0] ?? '');

        if (isNaN(time) || time < 0) {
            writer.writeError(
                `Invalid time value: "${command.positionals?.join(' ') ?? ''}". Please provide a positive number in milliseconds.`,
            );
            return;
        }

        let aborted = false;
        await new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
                subscription.unsubscribe();
                resolve();
            }, time);

            const subscription = onAbort.subscribe(() => {
                clearTimeout(timer);
                aborted = true;
                resolve();
            });
        });

        if (!aborted) {
            writer.writeInfo(`Slept for ${time}ms`);
        }
    }

    writeDescription(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;
        writer.writeln(
            t.t('cli.sleep.long_description', 'Pauses execution for the specified duration (in milliseconds)'),
        );
        writer.writeln();
        writer.writeln(`📋 ${t.t('cli.common.usage', 'Usage:')}`);
        writer.writeln(
            `  ${writer.wrapInColor('sleep <milliseconds>', CliForegroundColor.Cyan)}`,
        );
        writer.writeln();
        writer.writeln(`📝 ${t.t('cli.common.examples', 'Examples:')}`);
        writer.writeln(
            `  sleep 1000                   ${writer.wrapInColor('# Sleep for 1 second', CliForegroundColor.Green)}`,
        );
        writer.writeln(
            `  sleep 5000                   ${writer.wrapInColor('# Sleep for 5 seconds', CliForegroundColor.Green)}`,
        );
    }
}
