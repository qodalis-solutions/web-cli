import {
    CliForegroundColor,
    CliProcessCommand,
    CliProcessorMetadata,
    DefaultLibraryAuthor,
    ICliCommandProcessor,
    ICliExecutionContext,
} from '@qodalis/cli-core';
import { LIBRARY_VERSION } from '../version';

export class CliCalCommandProcessor implements ICliCommandProcessor {
    command = 'cal';

    version = LIBRARY_VERSION;

    aliases = ['calendar'];

    description = 'Display a calendar';

    author = DefaultLibraryAuthor;

    metadata?: CliProcessorMetadata = {
        icon: '📅',
        module: 'datetime',
    };

    parameters = [
        {
            name: 'month',
            aliases: ['m'],
            description: 'Month (1-12)',
            type: 'number' as const,
            required: false,
        },
        {
            name: 'year',
            aliases: ['y'],
            description: 'Year (e.g. 2024)',
            type: 'number' as const,
            required: false,
        },
    ];

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const { writer } = context;
        const now = new Date();

        const month =
            parseInt(command.args['month'] || command.args['m']) ||
            now.getMonth() + 1;
        const year =
            parseInt(command.args['year'] || command.args['y']) ||
            now.getFullYear();

        if (month < 1 || month > 12) {
            writer.writeError('Month must be between 1 and 12');
            context.process.exit(-1);
            return;
        }

        const monthNames = [
            'January',
            'February',
            'March',
            'April',
            'May',
            'June',
            'July',
            'August',
            'September',
            'October',
            'November',
            'December',
        ];

        const title = `${monthNames[month - 1]} ${year}`;
        const padding = Math.max(0, Math.floor((20 - title.length) / 2));

        writer.writeln(
            writer.wrapInColor(
                ' '.repeat(padding) + title,
                CliForegroundColor.Yellow,
            ),
        );
        writer.writeln(
            writer.wrapInColor('Su Mo Tu We Th Fr Sa', CliForegroundColor.Cyan),
        );

        const firstDay = new Date(year, month - 1, 1).getDay();
        const daysInMonth = new Date(year, month, 0).getDate();
        const today = now.getDate();
        const isCurrentMonth =
            now.getMonth() + 1 === month && now.getFullYear() === year;

        let line = '   '.repeat(firstDay);
        for (let day = 1; day <= daysInMonth; day++) {
            const dayStr = String(day).padStart(2);
            if (isCurrentMonth && day === today) {
                line += `\x1b[7m${dayStr}\x1b[0m `;
            } else {
                line += dayStr + ' ';
            }

            if ((firstDay + day) % 7 === 0 || day === daysInMonth) {
                writer.writeln(line);
                line = '';
            }
        }
    }

    writeDescription(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;
        writer.writeln(t.t('cli.cal.long_description', 'Display a monthly calendar'));
        writer.writeln(t.t('cli.cal.highlight_note', 'Current day is highlighted'));
        writer.writeln();
        writer.writeln(`📋 ${t.t('cli.common.usage', 'Usage:')}`);
        writer.writeln(
            `  ${writer.wrapInColor('cal', CliForegroundColor.Cyan)}                            ${t.t('cli.cal.current_month', 'Current month')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('cal --month=3 --year=2024', CliForegroundColor.Cyan)}      ${t.t('cli.cal.specific_month', 'Specific month')}`,
        );
    }
}
