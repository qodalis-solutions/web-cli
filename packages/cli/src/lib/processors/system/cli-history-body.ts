import { CliForegroundColor, CliProcessCommand, ICliExecutionContext } from '@qodalis/cli-core';
import { CliCommandHistory } from '../../services/cli-command-history';
import { CliCommandHistory_TOKEN } from '../../tokens';

/** The code of `history` and its sub-commands: one lazy chunk, loaded on first use. */
export const historyBody = {
    async list(_: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        const { writer } = context;
        const commandHistory = context.services.getRequired<CliCommandHistory>(CliCommandHistory_TOKEN);
        const history = commandHistory.getHistory();

        if (history.length === 0) {
            writer.writeInfo('📜 No command history yet');
            return;
        } else {
            writer.writeln(
                writer.wrapInColor(
                    `📜 Command history (${history.length} entries):`,
                    CliForegroundColor.Yellow,
                ),
            );
            history.forEach((command, index) => {
                writer.writeln(
                    `  ${writer.wrapInColor(String(index + 1).padStart(3), CliForegroundColor.Yellow)}  ${command}`,
                );
            });
        }
    },

    async clear(_: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        const commandHistory = context.services.getRequired<CliCommandHistory>(CliCommandHistory_TOKEN);
        await commandHistory.clearHistory();
        context.writer.writeInfo('Command history cleared');
    },

    async search(cmd: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        const commandHistory = context.services.getRequired<CliCommandHistory>(CliCommandHistory_TOKEN);
        const query = (cmd.positionals ?? []).join(' ');
        const limit = (cmd.args?.['n'] as number) ?? 0;

        const matches = commandHistory.search(query);

        if (matches.length === 0) {
            context.writer.writeInfo(
                query
                    ? `No history entries matching "${query}"`
                    : '📜 No command history yet',
            );
            return;
        }

        const displayed = limit > 0 ? matches.slice(-limit) : matches;
        const startOffset = limit > 0 ? matches.length - displayed.length : 0;

        context.writer.writeln(
            context.writer.wrapInColor(
                `📜 ${matches.length} match${matches.length !== 1 ? 'es' : ''}${query ? ` for "${query}"` : ''}:`,
                CliForegroundColor.Yellow,
            ),
        );

        displayed.forEach((command, i) => {
            const globalIndex = startOffset + i;
            const highlighted = query
                ? command.replace(
                      new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
                      (m) => context.writer.wrapInColor(m, CliForegroundColor.Cyan),
                  )
                : command;
            context.writer.writeln(
                `  ${context.writer.wrapInColor(String(globalIndex + 1).padStart(3), CliForegroundColor.Yellow)}  ${highlighted}`,
            );
        });
    },

    writeClearDescription(context: ICliExecutionContext): void {
        context.writer.writeln('Clears the command history');
    },

    writeSearchDescription(context: ICliExecutionContext): void {
        context.writer.writeln('Search command history for a pattern (case-insensitive substring match)');
        context.writer.writeln();
        context.writer.writeln(`📋 ${context.translator.t('cli.common.usage', 'Usage:')}`);
        context.writer.writeln(
            `  ${context.writer.wrapInColor('history search git', CliForegroundColor.Cyan)}          Show all history entries containing "git"`,
        );
        context.writer.writeln(
            `  ${context.writer.wrapInColor('history search git --n 5', CliForegroundColor.Cyan)}    Show last 5 matches`,
        );
    },

    writeDescription(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;
        writer.writeln(t.t('cli.history.long_description', 'Prints the command history of the current session'));
        writer.writeln();
        writer.writeln(`📋 ${t.t('cli.common.usage', 'Usage:')}`);
        writer.writeln(
            `  ${writer.wrapInColor('history', CliForegroundColor.Cyan)}                  ${t.t('cli.history.show', 'Show command history')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('history search <q>', CliForegroundColor.Cyan)}      ${t.t('cli.history.search', 'Search history for pattern')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('history clear', CliForegroundColor.Cyan)}            ${t.t('cli.history.clear', 'Clear all history')}`,
        );
        writer.writeln();
        writer.writeln(
            `💡 ${t.t('cli.history.arrow_hint', 'Use {keys} arrow keys to navigate through history', { keys: '↑/↓' })}`,
        );
        writer.writeln(
            `💡 ${t.t('cli.history.prefix_hint', 'Type a prefix then {key} to search history by prefix', { key: '↑' })}`,
        );
    },
};
