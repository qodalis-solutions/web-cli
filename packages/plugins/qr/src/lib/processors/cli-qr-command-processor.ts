import {
    CliForegroundColor,
    CliProcessCommand,
    CliProcessorMetadata,
    DefaultLibraryAuthor,
    ICliCommandProcessor,
    ICliConfigurationOption,
    ICliExecutionContext,
    getPluginConfigValue,
} from '@qodalis/cli-core';
import QRCodeStyling from 'qr-code-styling';
import { LIBRARY_VERSION } from '../version';

export class CliQrCommandProcessor implements ICliCommandProcessor {
    command = 'qr';

    description =
        'Provide utility functions to generate QR codes. Usage: qr generate --text "https://example.com" --fileName "my-qr"';

    author = DefaultLibraryAuthor;

    version = LIBRARY_VERSION;

    processors?: ICliCommandProcessor[] | undefined = [];

    metadata?: CliProcessorMetadata | undefined = {
        module: 'encoding',
        requiredCoreVersion: '>=3.0.0 <4.0.0',
        requiredCliVersion: '>=3.0.0 <4.0.0',
    };

    configurationOptions?: ICliConfigurationOption[] = [
        {
            key: 'defaultWidth',
            label: 'Default Width',
            description: 'Default QR code width in pixels',
            type: 'number',
            defaultValue: 300,
            validator: (v) => ({
                valid: typeof v === 'number' && v >= 50 && v <= 2000,
                message: 'Must be between 50 and 2000',
            }),
        },
        {
            key: 'defaultHeight',
            label: 'Default Height',
            description: 'Default QR code height in pixels',
            type: 'number',
            defaultValue: 300,
            validator: (v) => ({
                valid: typeof v === 'number' && v >= 50 && v <= 2000,
                message: 'Must be between 50 and 2000',
            }),
        },
    ];

    constructor() {
        this.processors = [
            {
                command: 'generate',
                description:
                    'Show a QR code in the terminal, and save it as a PNG with --download. Usage: qr generate --text "https://example.com"',
                parameters: [
                    {
                        name: 'text',
                        description: 'Text or URL to encode as a QR code',
                        type: 'string',
                        required: true,
                    },
                    {
                        name: 'fileName',
                        description: 'The file name (implies --download)',
                        type: 'string',
                        required: false,
                    },
                    {
                        name: 'download',
                        description: 'Save the QR code as a PNG file (it is only shown in the terminal otherwise)',
                        type: 'boolean',
                        required: false,
                    },
                ],
                processCommand: async (command, context) => {
                    const text = command.args['text'];

                    if (!text) {
                        context.writer.writeError(
                            'Missing required parameter: --text',
                        );
                        return;
                    }

                    const fileName = command.args['fileName'] || 'qr-code';
                    const width = command.args['width'] ?? getPluginConfigValue(context, 'qr', 'defaultWidth', 300);
                    const height = command.args['height'] ?? getPluginConfigValue(context, 'qr', 'defaultHeight', 300);

                    try {
                        context.notifier.info('Generating QR code');
                        const qrCode = new QRCodeStyling({
                            width,
                            height,
                            data: text,
                            type: 'svg',
                        });

                        // A quiet zone of four modules on every side, so the code scans on a dark theme. The margin is
                        // part of the width, so it is worked out from the module count (the PNG and `--download` are one image)
                        const modules: number = (qrCode as any)._qr?.getModuleCount?.() ?? 29;
                        qrCode.update({ margin: Math.round((4 * Math.min(width, height)) / (modules + 8)) });

                        // naming a file means saving it
                        const download = !!command.args['download'] || !!command.args['fileName'];

                        // Shown in the terminal, 12 rows high (only the height: the code stays square)
                        const blob = await qrCode.getRawData('png');
                        if (context.signal?.aborted) {
                            return;
                        }
                        if (!blob) {
                            context.writer.writeError(
                                'Failed to generate QR code: the library returned no image',
                            );
                            return;
                        }
                        await context.writer.writeImage(blob as Blob, {
                            alt: `QR code for ${text}`,
                            height: 12,
                        });
                        if (context.signal?.aborted) {
                            return;
                        }

                        if (download) {
                            await qrCode.download({
                                name: fileName,
                                extension: 'png',
                            });
                            context.writer.writeSuccess(
                                `QR Code for "${text}" downloaded as ${fileName}.png`,
                            );
                        } else {
                            context.writer.writeSuccess(
                                `QR Code for "${text}". Save it with --download or --fileName`,
                            );
                        }
                    } catch (err) {
                        context.writer.writeError(
                            `Failed to generate QR code: ${err}`,
                        );
                    }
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
        const { writer } = context;
        writer.writeln(
            'Show QR codes of text or URLs in the terminal, and save them as PNG',
        );
        writer.writeln();
        writer.writeln('📋 Usage:');
        writer.writeln(
            `  ${writer.wrapInColor('qr generate --text="<content>"', CliForegroundColor.Cyan)}`,
        );
        writer.writeln();
        writer.writeln('⚙️  Options:');
        writer.writeln(
            `  ${writer.wrapInColor('--text', CliForegroundColor.Yellow)}          Text or URL to encode (required)`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('--fileName', CliForegroundColor.Yellow)}      Output filename (default: qr-code)`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('--download', CliForegroundColor.Yellow)}      Save the PNG file (by default the code is only shown)`,
        );
        writer.writeln();
        writer.writeln('📝 Examples:');
        writer.writeln(
            `  qr generate --text="https://example.com"                ${writer.wrapInColor('# URL QR code', CliForegroundColor.Green)}`,
        );
        writer.writeln(
            `  qr generate --text="Hello!" --fileName="my-qr"          ${writer.wrapInColor('# Custom filename', CliForegroundColor.Green)}`,
        );
        writer.writeln(
            `  qr generate --text="Hello!" --download                  ${writer.wrapInColor('# Save qr-code.png', CliForegroundColor.Green)}`,
        );
    }
}
