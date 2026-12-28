import { aliasesFor, aliasOwner, CliAliasState, withAliases } from './alias-scope';
import {
    CliForegroundColor,
    CliProcessCommand,
    CliProcessorMetadata,
    CliStateConfiguration,
    DefaultLibraryAuthor,
    ICliCommandProcessor,
    ICliExecutionContext,
} from '@qodalis/cli-core';
import { LIBRARY_VERSION } from '../version';

export class CliUnAliasCommandProcessor implements ICliCommandProcessor {
    command = 'unalias';

    version = LIBRARY_VERSION;

    author = DefaultLibraryAuthor;

    description = 'Remove aliases for commands';

    valueRequired?: boolean | undefined = true;

    stateConfiguration?: CliStateConfiguration | undefined = {
        initialState: {},
        storeName: 'aliases',
    };

    metadata?: CliProcessorMetadata | undefined = {
        icon: '🔥',
        module: 'shell',
        sealed: true,
    };

    writeDescription(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;
        writer.writeln(t.t('cli.unalias.long_description', 'Remove a previously defined command alias'));
        writer.writeln();
        writer.writeln(`📋 ${t.t('cli.common.usage', 'Usage:')}`);
        writer.writeln(
            `  ${writer.wrapInColor('unalias <name>', CliForegroundColor.Cyan)}`,
        );
        writer.writeln();
        writer.writeln(`📝 ${t.t('cli.common.examples', 'Examples:')}`);
        writer.writeln(
            `  unalias h                    ${writer.wrapInColor('# Remove the "h" alias', CliForegroundColor.Green)}`,
        );
        writer.writeln(
            `  unalias cls                  ${writer.wrapInColor('# Remove the "cls" alias', CliForegroundColor.Green)}`,
        );
    }

    public async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const { writer } = context;

        const aliasToRemove = command.positionals?.[0] ?? '';

        const state = context.state.getState() as CliAliasState;
        const owner = aliasOwner(context);
        const aliases = aliasesFor(state, owner);

        if (!aliases[aliasToRemove]) {
            writer.writeError(`Alias ${aliasToRemove} not found`);
            context.process.exit(-1);
            return;
        }

        // From the latest saved aliases (another tab may have changed them)
        await context.state.update((saved) => {
            const updated = { ...aliasesFor(saved as CliAliasState, owner) };
            delete updated[aliasToRemove];
            return withAliases(saved as CliAliasState, owner, updated);
        });
    }
}
