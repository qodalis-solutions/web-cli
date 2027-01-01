import {
    ICliCommandProcessor,
    ICliExecutionContext,
    CliProcessCommand,
    ICliCommandAuthor,
    CliProcessorMetadata,
    CliIcon,
    DefaultLibraryAuthor,
    CliForegroundColor,
    ICliCommandChildProcessor,
    unquoteRawArgument,
} from '@qodalis/cli-core';
import { parseChartInput, renderBarChart, renderLineChart, renderSparkline } from '../chart-utils';
import { chartSizeFor, chartThemeFrom, drawBarChart, drawLineChart } from '../chart-canvas';
import { LIBRARY_VERSION } from '../version';

/** What stands for the image where none can be drawn: the data itself (200 characters at most). */
function altOf(kind: string, data: { label: string; value: number }[]): string {
    const text = `${kind}: ${data.map((d) => `${d.label} ${d.value}`).join(', ')}`;
    return text.length > 200 ? `${text.slice(0, 199)}…` : text;
}

export class CliChartCommandProcessor implements ICliCommandProcessor {
    command = 'chart';
    description = 'Draw charts from piped data (numbers or key:value pairs); --text writes them in characters';
    author: ICliCommandAuthor = DefaultLibraryAuthor;
    version = LIBRARY_VERSION;
    metadata: CliProcessorMetadata = {
        icon: CliIcon.Growth,
        module: 'text',
    };

    processors: ICliCommandChildProcessor[] = [
        {
            command: 'bar',
            description: 'Bar chart. Pipe numbers or key:value pairs.',
            parameters: [
                {
                    name: 'text',
                    description: 'Write the character chart instead of an image',
                    type: 'boolean',
                    required: false,
                },
            ],
            valueRequired: true,
            processCommand: async (cmd: CliProcessCommand, context: ICliExecutionContext) => {
                const raw = unquoteRawArgument(cmd.value ?? '') || (typeof cmd.data === 'string' ? cmd.data : '') || '';
                const data = parseChartInput(raw);
                if (!data.length) {
                    context.writer.writeError('No data. Pipe numbers or key:value pairs.');
                    return;
                }
                const width = Math.min((context.terminal?.cols ?? 80) - 20, 60);
                const lines = renderBarChart(data, width);
                // A pipe gets the character chart; the terminal gets the picture (or the characters with --text)
                context.process.output(lines);
                if (context.signal?.aborted) {
                    return;
                }
                if (cmd.args['text']) {
                    for (const line of lines) {
                        context.writer.writeln(
                            context.writer.wrapInColor(line, CliForegroundColor.Cyan),
                        );
                    }
                    return;
                }
                const { size, cols } = chartSizeFor(context.terminal?.cols, context.terminal?.options?.fontSize);
                const canvas = drawBarChart(data, chartThemeFrom(context.terminal?.options?.theme), size);
                await context.writer.writeImage(canvas, {
                    alt: altOf('bar chart', data),
                    width: cols,
                });
            },
            writeDescription: (context: ICliExecutionContext) => {
                const { writer } = context;
                writer.writeln('Draw a bar chart from piped data (an image; --text writes it in characters).');
                writer.writeln();
                writer.writeln('Usage:');
                writer.writeln(
                    `  ${writer.wrapInColor('echo "10\\n20\\n30" | chart bar', CliForegroundColor.Cyan)}`,
                );
                writer.writeln(
                    `  ${writer.wrapInColor('echo "Jan:100\\nFeb:200\\nMar:150" | chart bar', CliForegroundColor.Cyan)}`,
                );
            },
        },
        {
            command: 'line',
            description: 'Line chart. Pipe numbers or key:value pairs.',
            parameters: [
                {
                    name: 'text',
                    description: 'Write the character chart instead of an image',
                    type: 'boolean',
                    required: false,
                },
            ],
            valueRequired: true,
            processCommand: async (cmd: CliProcessCommand, context: ICliExecutionContext) => {
                const raw = unquoteRawArgument(cmd.value ?? '') || (typeof cmd.data === 'string' ? cmd.data : '') || '';
                const data = parseChartInput(raw);
                if (!data.length) {
                    context.writer.writeError('No data. Pipe numbers or key:value pairs.');
                    return;
                }
                const width = Math.min((context.terminal?.cols ?? 80) - 10, 60);
                const lines = renderLineChart(data, width);
                context.process.output(lines);
                if (context.signal?.aborted) {
                    return;
                }
                if (cmd.args['text']) {
                    for (const line of lines) {
                        context.writer.writeln(line);
                    }
                    const labels = data.map((d) => d.label.slice(0, 3));
                    context.writer.writeln('       ' + labels.join('  '));
                    return;
                }
                const { size, cols } = chartSizeFor(context.terminal?.cols, context.terminal?.options?.fontSize);
                const canvas = drawLineChart(
                    data.map((d) => d.value),
                    chartThemeFrom(context.terminal?.options?.theme),
                    size,
                    data.map((d) => d.label.slice(0, 6)),
                );
                await context.writer.writeImage(canvas, {
                    alt: altOf('line chart', data),
                    width: cols,
                });
            },
            writeDescription: (context: ICliExecutionContext) => {
                const { writer } = context;
                writer.writeln('Draw a line chart from piped data (an image; --text writes it in characters).');
                writer.writeln();
                writer.writeln('Usage:');
                writer.writeln(
                    `  ${writer.wrapInColor('echo "Jan:100\\nFeb:200\\nMar:150" | chart line', CliForegroundColor.Cyan)}`,
                );
            },
        },
        {
            command: 'sparkline',
            description: 'Single-line sparkline. Pipe numbers or key:value pairs.',
            valueRequired: true,
            processCommand: async (cmd: CliProcessCommand, context: ICliExecutionContext) => {
                const raw = unquoteRawArgument(cmd.value ?? '') || (typeof cmd.data === 'string' ? cmd.data : '') || '';
                const data = parseChartInput(raw);
                if (!data.length) {
                    context.writer.writeError('No data. Pipe numbers or key:value pairs.');
                    return;
                }
                const spark = renderSparkline(data);
                context.writer.writeln(spark);
                context.process.output(spark);
            },
            writeDescription: (context: ICliExecutionContext) => {
                const { writer } = context;
                writer.writeln('Render a compact single-line sparkline from piped data.');
                writer.writeln();
                writer.writeln('Usage:');
                writer.writeln(
                    `  ${writer.wrapInColor('echo "1\\n4\\n9\\n16\\n25" | chart sparkline', CliForegroundColor.Cyan)}`,
                );
            },
        },
    ];

    async processCommand(_: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        await context.executor.showHelp(_, context);
    }

    writeDescription(context: ICliExecutionContext): void {
        const { writer } = context;
        writer.writeln(this.description!);
        writer.writeln();
        writer.writeln('Commands:');
        writer.writeln(
            `  ${writer.wrapInColor('chart bar', CliForegroundColor.Cyan)}          Bar chart`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('chart line', CliForegroundColor.Cyan)}         Line chart`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('chart sparkline', CliForegroundColor.Cyan)}    Compact single-line sparkline`,
        );
        writer.writeln();
        writer.writeln('Examples:');
        writer.writeln(
            `  ${writer.wrapInColor('echo "10\\n20\\n30" | chart bar', CliForegroundColor.Cyan)}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('echo "Jan:100\\nFeb:200" | chart line', CliForegroundColor.Cyan)}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('echo "1\\n4\\n9\\n16" | chart sparkline', CliForegroundColor.Cyan)}`,
        );
    }
}
