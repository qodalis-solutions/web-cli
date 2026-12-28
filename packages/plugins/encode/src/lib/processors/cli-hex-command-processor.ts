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

export class CliHexCommandProcessor implements ICliCommandProcessor {
    command = 'hex';

    version = LIBRARY_VERSION;

    description = 'Hex encode/decode and number base conversions';

    author = DefaultLibraryAuthor;

    processors?: ICliCommandProcessor[] = [];

    metadata?: CliProcessorMetadata = {
        icon: '0️⃣',
        module: 'encoding',
    };

    constructor() {
        this.processors = [
            {
                command: 'encode',
                aliases: ['enc'],
                description: 'Encode text to hexadecimal',
                acceptsRawInput: true,
                valueRequired: true,
                processCommand: async (
                    command: CliProcessCommand,
                    context: ICliExecutionContext,
                ) => {
                    const text = (joinShellWords(command.value ?? '') ||
                        command.data ||
                        '') as string;
                    const hex = Array.from(new TextEncoder().encode(text))
                        .map((b) => b.toString(16).padStart(2, '0'))
                        .join('');
                    context.writer.writeln(hex);
                    context.process.output(hex);
                },
                writeDescription: (context: ICliExecutionContext) => {
                    const { writer } = context;
                    writer.writeln('Encode text to hexadecimal representation');
                    writer.writeln();
                    writer.writeln(`📋 ${context.translator.t('cli.common.usage', 'Usage:')}`);
                    writer.writeln(
                        `  ${writer.wrapInColor('hex encode <text>', CliForegroundColor.Cyan)}`,
                    );
                },
            },
            {
                command: 'decode',
                aliases: ['dec'],
                description: 'Decode hexadecimal to text',
                acceptsRawInput: true,
                valueRequired: true,
                processCommand: async (
                    command: CliProcessCommand,
                    context: ICliExecutionContext,
                ) => {
                    const hexStr = (joinShellWords(command.value ?? '') ||
                        command.data ||
                        '') as string;
                    try {
                        const bytes = new Uint8Array(
                            (hexStr.match(/.{1,2}/g) || []).map((byte) =>
                                parseInt(byte, 16),
                            ),
                        );
                        const text = new TextDecoder().decode(bytes);
                        context.writer.writeln(text);
                        context.process.output(text);
                    } catch {
                        context.writer.writeError('Invalid hex string');
                        context.process.exit(-1);
                    }
                },
                writeDescription: (context: ICliExecutionContext) => {
                    const { writer } = context;
                    writer.writeln('Decode hexadecimal back to text');
                    writer.writeln();
                    writer.writeln(`📋 ${context.translator.t('cli.common.usage', 'Usage:')}`);
                    writer.writeln(
                        `  ${writer.wrapInColor('hex decode <hex>', CliForegroundColor.Cyan)}`,
                    );
                },
            },
            {
                command: 'convert',
                aliases: ['conv'],
                description: 'Convert a number between bases',
                acceptsRawInput: true,
                valueRequired: true,
                parameters: [
                    {
                        name: 'from',
                        description: 'Source base (default: 10)',
                        type: 'number' as const,
                        required: false,
                    },
                    {
                        name: 'to',
                        description: 'Target base (default: 16)',
                        type: 'number' as const,
                        required: false,
                    },
                ],
                processCommand: async (
                    command: CliProcessCommand,
                    context: ICliExecutionContext,
                ) => {
                    const { writer } = context;
                    const input = (joinShellWords(command.value ?? '') || '') as string;
                    const fromBase = parseInt(command.args['from']) || 10;
                    const toBase = parseInt(command.args['to']) || 16;

                    if (
                        fromBase < 2 ||
                        fromBase > 36 ||
                        toBase < 2 ||
                        toBase > 36
                    ) {
                        writer.writeError('Base must be between 2 and 36');
                        context.process.exit(-1);
                        return;
                    }

                    try {
                        const num = parseInt(input, fromBase);
                        if (isNaN(num)) {
                            writer.writeError(
                                `Invalid number for base ${fromBase}`,
                            );
                            context.process.exit(-1);
                            return;
                        }
                        const result = num.toString(toBase);

                        writer.writeln(
                            `  ${writer.wrapInColor(`Base ${fromBase}:`, CliForegroundColor.Cyan)}  ${input}`,
                        );
                        writer.writeln(
                            `  ${writer.wrapInColor(`Base ${toBase}:`, CliForegroundColor.Cyan)}  ${result}`,
                        );

                        if (fromBase !== 10 && toBase !== 10) {
                            writer.writeln(
                                `  ${writer.wrapInColor('Base 10:', CliForegroundColor.Cyan)}  ${num}`,
                            );
                        }

                        context.process.output(result);
                    } catch {
                        writer.writeError('Conversion failed');
                        context.process.exit(-1);
                    }
                },
                writeDescription: (context: ICliExecutionContext) => {
                    const { writer } = context;
                    writer.writeln(
                        'Convert a number between different bases (2-36)',
                    );
                    writer.writeln();
                    writer.writeln(`📋 ${context.translator.t('cli.common.usage', 'Usage:')}`);
                    writer.writeln(
                        `  ${writer.wrapInColor('hex convert <number> [--from=N] [--to=N]', CliForegroundColor.Cyan)}`,
                    );
                    writer.writeln();
                    writer.writeln(`📝 ${context.translator.t('cli.common.examples', 'Examples:')}`);
                    writer.writeln(
                        `  hex convert 255                  ${writer.wrapInColor('# Decimal → Hex (ff)', CliForegroundColor.Green)}`,
                    );
                    writer.writeln(
                        `  hex convert ff --from=16 --to=2  ${writer.wrapInColor('# Hex → Binary (11111111)', CliForegroundColor.Green)}`,
                    );
                    writer.writeln(
                        `  hex convert 1010 --from=2        ${writer.wrapInColor('# Binary → Hex (a)', CliForegroundColor.Green)}`,
                    );
                },
            },
        ];
    }

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        await context.executor.showHelp(command, context);
    }

    writeDescription(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;
        writer.writeln(
            t.t('cli.hex.long_description', 'Hex encode/decode text and convert numbers between bases'),
        );
        writer.writeln();
        writer.writeln(`📋 ${t.t('cli.common.usage', 'Usage:')}`);
        writer.writeln(
            `  ${writer.wrapInColor('hex encode <text>', CliForegroundColor.Cyan)}                     ${t.t('cli.hex.text_to_hex', 'Text to hex')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('hex decode <hex>', CliForegroundColor.Cyan)}                      ${t.t('cli.hex.hex_to_text', 'Hex to text')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('hex convert <num> [--from --to]', CliForegroundColor.Cyan)}       ${t.t('cli.hex.base_conversion', 'Base conversion')}`,
        );
    }
}
