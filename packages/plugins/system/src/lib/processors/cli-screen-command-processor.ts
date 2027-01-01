import {
    CliForegroundColor,
    CliProcessCommand,
    CliProcessorMetadata,
    DefaultLibraryAuthor,
    ICliCommandProcessor,
    ICliExecutionContext,
} from '@qodalis/cli-core';
import { LIBRARY_VERSION } from '../version';

export class CliScreenCommandProcessor implements ICliCommandProcessor {
    command = 'screen';

    version = LIBRARY_VERSION;

    aliases = ['display'];

    description = 'Display screen and terminal information';

    author = DefaultLibraryAuthor;

    metadata?: CliProcessorMetadata = {
        icon: '🖥️',
        module: 'settings',
    };

    async processCommand(
        _: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const { view } = context;

        await view.keyValue(
            [
                ['Resolution', `${screen.width} x ${screen.height}`],
                ['Available', `${screen.availWidth} x ${screen.availHeight}`],
                ['Color Depth', `${screen.colorDepth}-bit`],
                ['Pixel Ratio', `${window.devicePixelRatio}x`],
                ['Orientation', screen.orientation?.type || 'unknown'],
            ],
            { title: '🖥️  Screen:' },
        );
        await view.keyValue(
            [
                ['Inner Size', `${window.innerWidth} x ${window.innerHeight}`],
                ['Outer Size', `${window.outerWidth} x ${window.outerHeight}`],
            ],
            { title: '🪟 Viewport:' },
        );
        await view.keyValue(
            [
                ['Columns', context.terminal.cols],
                ['Rows', context.terminal.rows],
            ],
            { title: '📟 Terminal:' },
        );
    }

    writeDescription(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;
        writer.writeln(t.t('cli.screen.long_description', 'Display screen, viewport, and terminal dimensions'));
        writer.writeln();
        writer.writeln(`📋 ${t.t('cli.common.usage', 'Usage:')}`);
        writer.writeln(
            `  ${writer.wrapInColor('screen', CliForegroundColor.Cyan)}`,
        );
        writer.writeln();
        writer.writeln(
            `📝 ${t.t('cli.screen.shows', 'Shows: resolution, color depth, pixel ratio, viewport size, terminal size')}`,
        );
    }
}
