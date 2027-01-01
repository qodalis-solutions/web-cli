import {
    ICliExecutionContext,
    CliProcessCommand,
    ICliCommandProcessor,
    CliForegroundColor,
    CliProcessorMetadata,
} from '@qodalis/cli-core';
import { DefaultLibraryAuthor } from '@qodalis/cli-core';
import { hotkeysInfo } from '../../constants';
import { LIBRARY_VERSION } from '../../version';

export class CliHotKeysCommandProcessor implements ICliCommandProcessor {
    command = 'hotkeys';

    version = LIBRARY_VERSION;

    aliases = ['shortcuts', 'keys'];

    description = 'Displays the hotkeys information';

    processors?: ICliCommandProcessor[] | undefined = [];

    author = DefaultLibraryAuthor;

    metadata?: CliProcessorMetadata | undefined = {
        sealed: true,
        icon: '🔥',
        module: 'shell',
    };

    async processCommand(
        _: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        await context.view.table(
            [
                { header: context.translator.t('cli.hotkeys.column.key', 'Key') },
                { header: context.translator.t('cli.help.column.description', 'Description'), truncate: 'end' },
            ],
            hotkeysInfo.map((hotkey) => [{ text: hotkey.key, style: 'accent' }, hotkey.description]),
        );
    }

    writeDescription(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;
        writer.writeln(t.t('cli.hotkeys.long_description', 'Displays all available keyboard shortcuts and hotkeys'));
        writer.writeln();
        writer.writeln(
            writer.wrapInColor(t.t('cli.common.usage', 'Usage:'), CliForegroundColor.Yellow),
        );
        writer.writeln(
            `  ${writer.wrapInColor('hotkeys', CliForegroundColor.Cyan)}`,
        );
    }
}
