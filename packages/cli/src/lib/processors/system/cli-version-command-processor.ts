import {
    ICliExecutionContext,
    CliProcessCommand,
    ICliCommandProcessor,
    ICliCommandAuthor,
    CliProcessorMetadata,
    CliIcon,
    CliForegroundColor,
    LIBRARY_VERSION as CORE_VERSION,
} from '@qodalis/cli-core';

import { DefaultLibraryAuthor } from '@qodalis/cli-core';
import { LIBRARY_VERSION } from '../../version';
import { getCliNameArt, resolveCliBranding } from '../../constants';

const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const RESET = '\x1b[0m';

export class CliVersionCommandProcessor implements ICliCommandProcessor {
    command = 'version';

    version = LIBRARY_VERSION;

    aliases = ['ver'];

    description?: string | undefined = 'Prints the version information';

    processors?: ICliCommandProcessor[] | undefined = [];

    author?: ICliCommandAuthor | undefined = DefaultLibraryAuthor;

    metadata?: CliProcessorMetadata | undefined = {
        sealed: true,
        icon: CliIcon.Settings,
        module: 'shell',
    };

    async processCommand(
        _: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const { writer } = context;

        writer.writeln(
            writer.wrapInColor(getCliNameArt(context.terminal.cols), CliForegroundColor.Cyan),
        );

        const framework = context.services.get<string>('cli-framework') ?? 'vanilla';
        // Always the Qodalis CLI's art and docs; an application's own name (branding) is one more row
        const branding = resolveCliBranding(context.options?.branding);

        writer.writeBox([
            ...(branding.custom
                ? [`${DIM}App${RESET}        ${writer.wrapInColor(branding.name, CliForegroundColor.Cyan)}`]
                : []),
            `${DIM}CLI${RESET}        ${writer.wrapInColor(`v${LIBRARY_VERSION}`, CliForegroundColor.Green)}`,
            `${DIM}Core${RESET}       ${writer.wrapInColor(`v${CORE_VERSION}`, CliForegroundColor.Green)}`,
            `${DIM}Framework${RESET}  ${writer.wrapInColor(framework, CliForegroundColor.Cyan)}`,
            `${DIM}Docs${RESET}       ${writer.wrapInColor('https://cli.qodalis.com/docs/', CliForegroundColor.Blue)}`,
        ], { borderColor: CliForegroundColor.White });

        writer.writeln();
    }

    writeDescription(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;
        writer.writeln(
            t.t('cli.version.long_description', 'Prints the current version of the CLI and documentation link'),
        );
        writer.writeln();
        writer.writeln(
            writer.wrapInColor(t.t('cli.common.usage', 'Usage:'), CliForegroundColor.Yellow),
        );
        writer.writeln(
            `  ${writer.wrapInColor('version', CliForegroundColor.Cyan)}`,
        );
        writer.writeln();
        writer.writeln(
            `  ${DIM}Docs${RESET}  ${writer.wrapInColor('https://cli.qodalis.com/docs/', CliForegroundColor.Blue)}`,
        );
    }
}
